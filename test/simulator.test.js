const { test } = require('node:test');
const assert = require('node:assert/strict');
const { writeText, createParser } = require('../src/dwin/protocol');
const fields = require('../src/dwin/vp-map');
const { createSimulator } = require('../src/simulator/state');
const { createDisplay } = require('../src/services/display');
const { createApp } = require('../src/web/app');

test('texto DGUS: endereço, LEN, conteúdo e limpeza de mensagem anterior', () => {
  const frame = writeText(fields.status, 'Em teste');
  assert.equal(frame.toString('hex'), '5aa513821000456d207465737465ffffffffffffffff');
  const memory = Buffer.alloc(16);
  writeText(fields.status, 'Finalizado').copy(memory, 0, 6);
  frame.copy(memory, 0, 6);
  assert.equal(memory.subarray(0, 8).toString(), 'Em teste');
  assert.ok(memory.subarray(8).every(byte => byte === 0xff));
  assert.equal(writeText(fields.clock, '23:59').toString('hex'), '5aa50b82101032333a3539ffffff');
  assert.throws(() => writeText(fields.status, 'x'.repeat(15)), RangeError);
  assert.throws(() => writeText(fields.status, 'Tensão'), TypeError);
});

test('parser preserva todos os pontos de fragmentação e frames concatenados', () => {
  const frames = [Buffer.from('5aa503824f4b', 'hex'), Buffer.from('5aa506835000011234', 'hex')];
  const input = Buffer.concat([Buffer.from([0xff, 0, 0x5a]), ...frames]);
  for (let split = 0; split <= input.length; split++) {
    const received = [];
    const parse = createParser(frame => received.push(frame));
    parse(input.subarray(0, split));
    parse(input.subarray(split));
    assert.deepEqual(received, frames, `divisão ${split}`);
  }
  const received = [];
  const parse = createParser(frame => received.push(frame));
  for (const byte of input) parse(Buffer.from([byte]));
  assert.deepEqual(received, frames);
});

test('relógio segue o fuso definido e muda corretamente de dia', () => {
  const simulator = createSimulator();
  assert.equal(simulator.snapshot(new Date('2026-10-07T02:59:59Z')).clock, '23:59');
  assert.equal(simulator.snapshot(new Date('2026-10-07T03:00:00Z')).clock, '00:00');
});

test('web Start/Stop publica estado e mantém comportamento com falha serial', async t => {
  const frames = [];
  let fail = false;
  const connection = { info: { mode:'serial', connected:true }, async send(frame) {
    if (fail) throw new Error('Cabo desconectado');
    frames.push(frame);
  } };
  const simulator = createSimulator();
  const display = createDisplay(connection);
  const server = createApp(simulator, connection, display).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await (await fetch(`${base}/api/state`)).json()).status, 'Aguardando');
  assert.match(await (await fetch(base)).text(), /Start · Iniciar/);
  assert.equal((await fetch(`${base}/api/start`, { method:'POST' })).status, 409);
  simulator.receiveInput('voltage', '5000');
  simulator.receiveInput('duration', '10');
  simulator.receiveInput('temperature', '25');
  for (const [action, status] of [['start', 'Carregando'], ['stop', 'Descarregando']]) {
    const state = await (await fetch(`${base}/api/${action}`, { method:'POST' })).json();
    assert.equal(state.status, status);
    assert.equal(state.sent, true);
    assert.equal(frames.at(-2).readUInt16BE(4), 0x1000);
    assert.deepEqual(frames.at(-2), writeText(fields.status, status));
    assert.equal(frames.at(-1).readUInt16BE(4), 0x1010);
  }
  fail = true;
  const failed = await (await fetch(`${base}/api/stop`, { method:'POST' })).json();
  assert.equal(failed.status, 'Descarregando');
  assert.equal(failed.sent, false);
  assert.equal(failed.connection.error, 'Cabo desconectado');
  fail = false;
  assert.equal(await display.publish(simulator.snapshot()), true);
});
