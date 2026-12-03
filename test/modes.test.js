const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSimulator } = require('../src/simulator/state');
const { createDisplay } = require('../src/services/display');
const { createInputReceiver } = require('../src/services/inputs');
const { createParser } = require('../src/dwin/protocol');
const { createApp } = require('../src/web/app');

function setup() {
  const simulator = createSimulator();
  const frames = [];
  const connection = { info: { mode: 'serial' }, async send(frame) { frames.push(frame); } };
  const display = createDisplay(connection);
  const receiver = createInputReceiver(simulator, display);
  return { simulator, frames, connection, display, receiver };
}

test('modos: padrão, três códigos, repetição idempotente e resposta no VP visual', async () => {
  const { simulator, display, receiver, frames } = setup();
  await display.mode(simulator.snapshot());
  assert.equal(frames[0].toString('hex'), '5aa5058230000001');
  const jobs = [];
  const parser = createParser(frame => jobs.push(receiver.receive(frame)));
  for (const byte of Buffer.from('5aa5068330100100025aa5068330100100025aa5068330100100035aa506833010010001', 'hex')) {
    parser(Buffer.from([byte]));
  }
  await Promise.all(jobs);
  assert.deepEqual(frames.slice(1).map(f => f.toString('hex')), [
    '5aa5058230000002', '5aa5058230000002', '5aa5058230000003', '5aa5058230000001',
  ]);
  assert.equal(simulator.snapshot().mode.name, 'constant');
  assert.equal(receiver.info.lastMode.returned, true);
  assert.equal(simulator.snapshot().selections.darPi, false);
});

test('modos: eventos inválidos, ACK e eco visual não alteram seleção; recupera após falha', async () => {
  const { simulator, connection, receiver, display, frames } = setup();
  for (const frame of ['5aa506833010010004', '5aa5088330100200010002', '5aa503824f4b', '5aa506833000010003']) {
    await receiver.receive(Buffer.from(frame, 'hex'));
  }
  assert.equal(frames.length, 0);
  assert.equal(simulator.snapshot().mode.name, 'constant');
  const send = connection.send;
  connection.send = async () => { throw new Error('Falha serial'); };
  await receiver.receive(Buffer.from('5aa506833010010003', 'hex'));
  assert.equal(simulator.snapshot().mode.name, 'steps');
  assert.equal(receiver.info.lastMode.returned, false);
  connection.send = send;
  await display.mode(simulator.snapshot());
  assert.equal(frames.at(-1).toString('hex'), '5aa5058230000003');
  await receiver.receive(Buffer.from('5aa506833010010002', 'hex'));
  assert.equal(receiver.info.error, null);
});

test('modo fica registrado no Start e troca durante ensaio é rejeitada/restaurada', async t => {
  const { simulator, connection, display, receiver } = setup();
  for (const [key,value] of [['voltage','5000'],['duration','10'],['temperature','25']]) simulator.receiveInput(key,value);
  simulator.selectMode('ramp');
  const server = createApp(simulator, connection, display, receiver).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const started = await (await fetch(`${base}/api/start`, { method:'POST' })).json();
  assert.equal(started.testConfiguration.mode, 'ramp');
  await receiver.receive(Buffer.from('5aa506833010010003','hex'));
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.mode.label, 'Rampa');
  assert.match(state.reception.error, /bloqueado/);
  assert.equal(state.testConfiguration.mode, 'ramp');
  assert.throws(() => simulator.start());
  assert.equal(simulator.snapshot().testConfiguration.mode, 'ramp');
  simulator.stop();
  assert.throws(() => simulator.selectMode('steps'));
  assert.throws(() => simulator.selectMode('invalid'));
  assert.equal(createSimulator().snapshot().mode.name, 'constant');
});
