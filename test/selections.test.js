const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSimulator } = require('../src/simulator/state');
const { createDisplay } = require('../src/services/display');
const { createInputReceiver } = require('../src/services/inputs');
const { createParser } = require('../src/dwin/protocol');

function setup() {
  const simulator = createSimulator();
  const frames = [];
  const connection = { info: {}, async send(frame) { frames.push(frame); } };
  const display = createDisplay(connection);
  const receiver = createInputReceiver(simulator, display);
  return { simulator, frames, display, receiver, connection };
}

test('círculos começam vazios, toques repetidos alternam no controlador e são independentes', async () => {
  const { simulator, frames, display, receiver } = setup();
  await display.selections(simulator.snapshot());
  assert.deepEqual(frames.slice(0, 2).map(f => f.toString('hex')), ['5aa5058240500000','5aa5058240600000']);
  const dar = Buffer.from('5aa506834070010001', 'hex');
  const dd = Buffer.from('5aa506834070010002', 'hex');
  const jobs = [];
  const parse = createParser(frame => jobs.push(receiver.receive(frame)));
  const input = Buffer.concat([dar, dd, dar]);
  for (const byte of input) parse(Buffer.from([byte]));
  await Promise.all(jobs);
  assert.deepEqual(simulator.snapshot().selections, { darPi: false, dd: true });
  assert.deepEqual(frames.filter(f => f.readUInt16BE(4) < 0x8000).slice(2).map(f => f.toString('hex')), [
    '5aa5058240500001','5aa5058240600000',
    '5aa5058240500001','5aa5058240600001',
    '5aa5058240500000','5aa5058240600001',
  ]);
  assert.equal(receiver.info.lastButton.returned, true);
  const copied = simulator.snapshot(); copied.selections.dd = false;
  assert.equal(simulator.snapshot().selections.dd, true);
  assert.deepEqual(createSimulator().snapshot().selections, { darPi: false, dd: false });
});

test('oito SPs ocultam/restauram ponteiros sem escrever nos dados; tabela OR completa', async () => {
  const { simulator, frames, display } = setup();
  const components = require('../src/dwin/vp-map').resultComponents;
  for (const [darPi, dd] of [[false,false], [true,false], [true,true], [false,true], [false,false]]) {
    const state = simulator.snapshot(); state.selections = { darPi, dd };
    frames.length = 0;
    await display.selections(state);
    assert.equal(frames.length, 10);
    for (const [i, component] of components.entries()) {
      const frame = frames[i + 2];
      assert.equal(frame.length, 8);
      assert.equal(frame.readUInt16BE(4), component.sp);
      assert.equal(frame.readUInt16BE(6), darPi || dd ? component.vp : 0xff00);
    }
  }
});

test('ACK, VPs visuais e eventos inválidos não alternam seleções', async () => {
  const { receiver, simulator, frames } = setup();
  for (const hex of ['5aa503824f4b', '5aa506834050010001', '5aa506834070010003', '5aa5088340700200010002']) {
    await receiver.receive(Buffer.from(hex, 'hex'));
  }
  assert.deepEqual(simulator.snapshot().selections, { darPi: false, dd: false });
  assert.equal(frames.length, 0);
  assert.match(receiver.info.error, /WORD/);
  await receiver.receive(Buffer.from('5aa506834070010001', 'hex'));
  assert.equal(receiver.info.error, null);
  assert.equal(simulator.snapshot().selections.darPi, true);
});

test('falha de envio preserva a decisão e publicação seguinte reapresenta o estado', async () => {
  const { receiver, simulator, connection, display, frames } = setup();
  const send = connection.send;
  connection.send = async () => { throw new Error('Sem serial'); };
  await receiver.receive(Buffer.from('5aa506834070010001', 'hex'));
  assert.equal(simulator.snapshot().selections.darPi, true);
  assert.equal(receiver.info.lastButton.returned, false);
  connection.send = send;
  await display.selections(simulator.snapshot());
  assert.equal(frames[0].toString('hex'), '5aa5058240500001');
});
