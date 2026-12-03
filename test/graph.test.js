const { test } = require('node:test');
const assert = require('node:assert/strict');
const { switchPage, clearCurve, writeCurve, createParser } = require('../src/dwin/protocol');
const { resistanceCurve } = require('../src/simulator/graph');
const { createSimulator } = require('../src/simulator/state');
const { createDisplay } = require('../src/services/display');
const { createInputReceiver } = require('../src/services/inputs');
const fields = require('../src/dwin/vp-map');

function setup() {
  let now = 0;
  const simulator = createSimulator('UTC', () => now);
  const frames = [];
  const connection = { info: { mode: 'demo' }, async send(frame) { frames.push(frame); } };
  const display = createDisplay(connection);
  return { simulator, frames, connection, display, receiver: createInputReceiver(simulator, display),
    advance(ms) { now = ms; } };
}
const open = Buffer.from('5aa506834010014010', 'hex');
const back = Buffer.from('5aa506834080010001', 'hex');

test('protocolo: página, limpeza exclusiva do canal3 e máscara de curva', () => {
  assert.equal(switchPage(2).toString('hex'), '5aa5078200845a010002');
  assert.equal(switchPage(0).toString('hex'), '5aa5078200845a010000');
  assert.equal(clearCurve(3).toString('hex'), '5aa5058203070000');
  assert.equal(writeCurve(3, [0, 1000]).toString('hex'), '5aa5068408000003e8');
  const full = writeCurve(3, Array(126).fill(1000));
  assert.equal(full[2], full.length - 3);
  for (const channel of [-1, 8, 1.5]) {
    assert.throws(() => clearCurve(channel));
    assert.throws(() => writeCurve(channel, [1]));
  }
  for (const values of [[], Array(127).fill(1), [-1], [65536], [NaN]]) {
    assert.throws(() => writeCurve(3, values));
  }
});

test('projeção temporal: interpolação, limites, histórico vazio e extremo estreito', () => {
  assert.deepEqual(resistanceCurve([], fields.graph), []);
  const rows = [{seconds:0,resistanceMOhm:0}, {seconds:10,resistanceMOhm:1000}];
  const curve = resistanceCurve(rows, fields.graph);
  assert.equal(curve.length, 936);
  assert.equal(curve[0], 0);
  assert.equal(curve.at(-1), 1000);
  assert.ok(Math.abs(curve[468] - 500) <= 1);
  const long = Array.from({length:6101}, (_,i) => ({seconds:i/10,resistanceMOhm:500}));
  long[1234].resistanceMOhm = 1;
  long[1235].resistanceMOhm = 999;
  const before = structuredClone(long);
  const projected = resistanceCurve(long, fields.graph);
  assert.equal(projected.length, 936);
  assert.ok(projected.includes(1)); assert.ok(projected.includes(999));
  assert.deepEqual(long, before);
  assert.deepEqual(resistanceCurve([{seconds:0,resistanceMOhm:null}], fields.graph), Array(936).fill(0));
  assert.deepEqual(resistanceCurve([{seconds:0,resistanceMOhm:2000}], fields.graph), Array(936).fill(1000));
});

test('toque fragmentado abre vazio, ensaio envia curva inteira sem intercalar displays, Voltar navega', async () => {
  const { simulator, frames, display, receiver, advance } = setup();
  const jobs = [];
  const parse = createParser(frame => jobs.push(receiver.receive(frame)));
  for (const byte of open) parse(Buffer.from([byte]));
  await Promise.all(jobs);
  assert.equal(frames[0].toString('hex'), '5aa5058203070000');
  assert.equal(frames[1].readUInt16BE(4), 0x5400);
  assert.equal(frames[2].toString('hex'), '5aa5078200845a010002');
  assert.equal(receiver.info.lastNavigation.points, 0);
  for (const [name, raw] of [['voltage','5000'],['duration','10'],['temperature','25']]) simulator.receiveInput(name,raw);
  simulator.start(); advance(18000);
  const history = simulator.history();
  assert.equal(simulator.snapshot().active, false);
  frames.length = 0;
  // Publicação concorrente fica atrás de toda a transferência da curva.
  const graphJob = display.graph(resistanceCurve(history, fields.graph));
  const publishJob = display.publish(simulator.snapshot());
  assert.equal(await graphJob, true); await publishJob;
  assert.equal(frames[0].readUInt16BE(4), 0x0307);
  const packets = frames.filter(f=>f[3]===0x84);
  assert.equal(packets.length, 8);
  assert.ok(packets.every(f=>f[4]===8 && f[2]===f.length-3));
  assert.equal(packets.reduce((sum,f)=>sum+(f.length-5)/2,0),936);
  assert.equal(frames[9].readUInt16BE(4), 0x5400);
  assert.equal(frames[10].toString('hex'), '5aa5078200845a010002');
  assert.equal(frames[11].readUInt16BE(4), 0x2000);
  frames.length = 0;
  await receiver.receive(open);
  assert.equal(receiver.info.lastNavigation.points,936);
  assert.equal(receiver.info.lastNavigation.endSeconds,18);
  assert.deepEqual(simulator.history(),history);
  await receiver.receive(back);
  assert.equal(frames.at(-1).toString('hex'),'5aa5078200845a010000');
  assert.equal(receiver.info.lastNavigation.returned,true);
});

test('navegação rejeita códigos/tamanhos inválidos e recupera após falha serial', async () => {
  const { frames, connection, receiver } = setup();
  for (const hex of ['5aa506834010010001','5aa5088340100240100001','5aa506834080010002','5aa503844f4b']) {
    await receiver.receive(Buffer.from(hex,'hex'));
  }
  assert.equal(frames.length,0);
  const send = connection.send;
  connection.send = async () => { throw new Error('Serial indisponível'); };
  await receiver.receive(open);
  assert.equal(receiver.info.lastNavigation.returned,false);
  assert.match(receiver.info.error,/falhou/);
  connection.send = send;
  await receiver.receive(open);
  assert.equal(receiver.info.error,null);
  assert.equal(receiver.info.lastNavigation.returned,true);
  assert.equal(frames[0].toString('hex'), '5aa5058203070000');
  assert.equal(frames[1].readUInt16BE(4),0x5400);
  assert.equal(frames[2].toString('hex'), '5aa5078200845a010002');
});
