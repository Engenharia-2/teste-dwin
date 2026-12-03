const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createConnection } = require('../src/dwin/serial');
const { parseFrame, decodeInputText, writeText } = require('../src/dwin/protocol');
const fields = require('../src/dwin/vp-map');
const { validateInput } = require('../src/simulator/inputs');
const { createSimulator } = require('../src/simulator/state');
const { createInputReceiver } = require('../src/services/inputs');
const { createDisplay } = require('../src/services/display');
const { createApp } = require('../src/web/app');

function upload(vp, text) {
  const data = Buffer.alloc(Math.ceil((text.length + 2) / 2) * 2, 0xff);
  data.write(text, 'ascii');
  const frame = Buffer.alloc(7 + data.length);
  frame.set([0x5a, 0xa5, 4 + data.length, 0x83, vp >> 8, vp & 255, data.length / 2]);
  data.copy(frame, 7);
  return frame;
}

test('decodifica ASCII, terminadores e rejeita contagem inconsistente', () => {
  const frame = upload(0x1020, '5000');
  assert.equal(decodeInputText(parseFrame(frame).data), '5000');
  frame[6]++;
  assert.throws(() => parseFrame(frame), /WORDs/);
  assert.equal(parseFrame(Buffer.from('5aa503824f4b', 'hex')), null);
  assert.equal(decodeInputText(Buffer.from([0x32, 0x35, 0, 0])), '25');
  assert.throws(() => decodeInputText(Buffer.from([0x01, 0xf4])), /ASCII/);
});

test('validação de limites, decimais e entrada inválida completa', () => {
  assert.equal(validateInput('voltage', '10000').value, 10000);
  assert.equal(validateInput('temperature', '-2,5').text, '-2,5 C');
  assert.equal(validateInput('temperature', '1.1').value, 1.1);
  assert.equal(validateInput('temperature', '20.07').value, 20.07);
  assert.throws(() => validateInput('temperature', '20.071'));
  assert.equal(validateInput('duration', '10').text, '10 s');
  assert.throws(() => validateInput('duration', '60.5'));
  assert.throws(() => validateInput('voltage', '499'));
  assert.throws(() => validateInput('voltage', '500.5'));
  for (const text of ['0', '-1', '10000.01', '5000 V', '', '1e3', '12abc', '1,2.3', '1'.repeat(11)]) {
    assert.throws(() => validateInput('voltage', text), undefined, text);
  }
  assert.throws(() => validateInput('duration', '0'));
  assert.equal(validateInput('temperature', '0').value, 0);
});

test('temperatura usa somente ASCII e escrita fica dentro da reserva', () => {
  const frame = writeText(fields.temperature, '25 C');
  assert.equal(frame.subarray(6, 10).toString('hex'), '32352043');
  assert.equal(frame.length, 30);
  assert.ok(frame.subarray(10).every(byte => byte === 0xff));
  assert.ok(fields.temperature.vp + (frame.length - 6) / 2 <= 0x1050);
});

test('Start exige três entradas e preserva configuração durante o ensaio', () => {
  let now = 0;
  const simulator = createSimulator('America/Sao_Paulo', () => now);
  assert.throws(() => simulator.start());
  simulator.receiveInput('voltage', '5000');
  simulator.receiveInput('duration', '10');
  assert.throws(() => simulator.start());
  simulator.receiveInput('temperature', '25');
  simulator.start();
  assert.throws(() => simulator.receiveInput('voltage', '9000'), /bloqueados/);
  assert.throws(() => simulator.start());
  assert.equal(simulator.snapshot().testConfiguration.voltage, 5000);
  simulator.stop();
  now = 3000;
  simulator.snapshot();
  simulator.receiveInput('voltage', '9000');
  simulator.start();
  assert.equal(simulator.snapshot().testConfiguration.voltage, 9000);
  simulator.stop();
  now = 6000;
  simulator.snapshot();
  simulator.receiveInput('temperature', 'invalido');
  assert.equal(simulator.snapshot().ready, false);
  assert.throws(() => simulator.start());
});

test('serial fragmentada -> três campos -> resposta com unidade -> API', async t => {
  let port;
  const written = [];
  class FakePort extends EventEmitter {
    constructor() { super(); port = this; this.isOpen = false; }
    open(cb) { this.isOpen = true; cb(); }
    write(frame, cb) { written.push(Buffer.from(frame)); cb(); }
    drain(cb) { cb(); }
    close(cb) { this.isOpen = false; this.emit('close'); cb(); }
  }
  const connection = createConnection('TEST', FakePort);
  const simulator = createSimulator();
  const display = createDisplay(connection);
  const receiver = createInputReceiver(simulator, display);
  const processing = [];
  connection.onFrame(frame => processing.push(receiver.receive(frame)));
  await connection.open();
  const bytes = Buffer.concat([upload(0x1020, '5000'), upload(0x1030, '10'), upload(0x1040, '25,5')]);
  for (const byte of bytes) port.emit('data', Buffer.from([byte]));
  await Promise.all(processing);
  assert.equal(written.length, 3);
  for (const [i, name, text] of [[0,'voltage','5000 V'],[1,'duration','10 s'],[2,'temperature','25,5 C']]) {
    assert.deepEqual(written[i], writeText(fields[name], text));
  }
  const server = createApp(simulator, connection, display, receiver).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await connection.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.ready, true);
  assert.equal(state.inputs.temperature.value, 25.5);
  assert.equal(state.inputs.duration.text, '10 s');
  assert.equal(state.reception.lastInput.returned, true);
  const started = await (await fetch(`${base}/api/start`, { method:'POST' })).json();
  assert.equal(started.testConfiguration.mode, 'constant');
  assert.equal(started.testConfiguration.duration, 10);
  const count = written.length;
  await display.publish(simulator.snapshot());
  assert.equal(written.length, count + 11); // Medições/resultados + status/hora.
  await receiver.receive(Buffer.from('5aa503824f4b', 'hex'));
  await receiver.receive(upload(0x3000, '1'));
  assert.equal(written.length, count + 11);
  await fetch(`${base}/api/stop`, { method:'POST' });
  // Tentativas durante descarga devem ser rejeitadas e restaurar o valor original.
  await receiver.receive(upload(0x1020, '10001'));
  assert.equal(simulator.snapshot().inputs.voltage.value, 5000);
  assert.match(receiver.info.error, /bloqueados/);
  await receiver.receive(upload(0x1020, '500'));
  assert.deepEqual(written.at(-1), writeText(fields.voltage, '5000 V'));
});

test('falha de envio não derruba recepção e recuperação aceita próxima entrada', async () => {
  let fail = true;
  const simulator = createSimulator();
  const connection = { info:{}, async send() { if (fail) throw new Error('Serial fechada'); } };
  const receiver = createInputReceiver(simulator, createDisplay(connection));
  await receiver.receive(upload(0x1020, '5000'));
  assert.equal(simulator.snapshot().inputs.voltage.value, 5000);
  assert.equal(receiver.info.lastInput.returned, false);
  assert.match(receiver.info.error, /falhou/);
  fail = false;
  await receiver.receive(upload(0x1020, '1000'));
  assert.equal(receiver.info.lastInput.returned, true);
  assert.equal(receiver.info.error, null);
});
