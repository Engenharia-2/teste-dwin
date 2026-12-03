const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSimulator } = require('../src/simulator/state');
const { formatGraphSummary } = require('../src/simulator/summary');
const { createInputReceiver } = require('../src/services/inputs');
const { createDisplay } = require('../src/services/display');
const { writeText, writeMultilineText } = require('../src/dwin/protocol');
const fields = require('../src/dwin/vp-map');
const open = Buffer.from('5aa506834010014010','hex');

function setup() {
  let now = 0;
  const simulator = createSimulator('UTC', () => now);
  const frames = [];
  const connection = {info:{mode:'demo'},async send(frame){frames.push(frame);}};
  const display = createDisplay(connection);
  return {simulator,frames,connection,display,receiver:createInputReceiver(simulator,display),
    advance(ms){now=ms;}, start(mode='constant',scenario='healthy'){
      for(const [key,value] of [['voltage','5000'],['duration','10'],['temperature','25']]) simulator.receiveInput(key,value);
      simulator.selectMode(mode);simulator.setScenario(scenario);simulator.start();
    }};
}
function text(frame) {
  const data=frame.subarray(6),end=data.indexOf(0xff);
  return data.subarray(0,end<0?data.length:end).toString('ascii');
}

test('resumo usa configuração do Start e leitura final pré-descarga, não residual nem novas entradas', () => {
  const {simulator,start,advance}=setup();start();advance(18000);
  const capture=simulator.captureGraph();
  assert.equal(capture.history.at(-1).voltageV,0);
  assert.equal(capture.reading.voltageV,5000);
  const original=formatGraphSummary(capture);
  assert.match(original,/Resultado: Aprovado\r\nModo: Constante/);
  assert.match(original,/Tensao final: 5000 V/);
  assert.match(original,/Configurado: 10 s\r\nTempo total: 18 s\r\nTemperatura: 25 C/);
  assert.equal(original.split('\r\n').length,8);
  for(const [key,value] of [['voltage','1000'],['duration','5'],['temperature','40']])simulator.receiveInput(key,value);
  simulator.selectMode('steps');
  assert.equal(formatGraphSummary(simulator.captureGraph()),original);
  capture.configuration.temperature=99;
  capture.history[0].voltageV=1234;
  assert.equal(formatGraphSummary(simulator.captureGraph()),original);
});

test('resumo parcial fica congelado com a curva; cancelamento, falha serial e reprovação são distintos', async () => {
  const {simulator,start,advance,receiver}=setup();
  assert.equal(formatGraphSummary(simulator.captureGraph()),'Sem ensaio');
  start('ramp');advance(4300);await receiver.receive(open);
  const captured=receiver.info.lastNavigation.summary;
  assert.match(captured,/^Resultado parcial/);
  assert.match(captured,/Tempo total: 4,3 s/);
  advance(5000);simulator.stop();advance(8000);
  assert.equal(receiver.info.lastNavigation.summary,captured);
  assert.match(formatGraphSummary(simulator.captureGraph()),/Resultado: Cancelado/);
  const lost=setup();lost.start();lost.advance(2300);lost.simulator.communicationLost('USB');lost.advance(5300);
  assert.match(formatGraphSummary(lost.simulator.captureGraph()),/Resultado: Falha serial/);
  const failed=setup();failed.start('constant','failed');failed.advance(18000);
  assert.match(formatGraphSummary(failed.simulator.captureGraph()),/Resultado: Reprovado/);
  const instant=setup();instant.start();instant.simulator.stop();instant.advance(3000);
  assert.match(formatGraphSummary(instant.simulator.captureGraph()),/R final: -- MOhm/);
});

test('protocolo permite somente CRLF no resumo, reserva240bytes e limpa sobras de texto longo', () => {
  const frame=writeMultilineText(fields.graphSummary,'Linha 1\r\nLinha 2');
  assert.equal(frame.length,246);assert.equal(frame[2],243);
  assert.equal(frame.readUInt16BE(4),0x5400);
  assert.ok(frame.includes(Buffer.from([0x0d,0x0a])));
  assert.equal(text(frame),'Linha 1\r\nLinha 2');
  assert.ok(writeMultilineText(fields.graphSummary,'Sem ensaio').subarray(16).every(byte=>byte===0xff));
  for(const value of ['A\nB','A\rB','A\tB','Tensão','x'.repeat(239)]) {
    assert.throws(()=>writeMultilineText(fields.graphSummary,value));
  }
  assert.throws(()=>writeText(fields.status,'A\r\nB'));
  assert.equal(writeMultilineText(fields.graphSummary,'x'.repeat(238)).length,246);
});

test('resumo é enviado antes de abrir02, cabe na reserva e falha no envio impede a navegação', async () => {
  const {simulator,start,advance,receiver,frames,connection}=setup();start();advance(18000);
  await receiver.receive(open);
  const summary=frames.find(frame=>frame[3]===0x82&&frame.readUInt16BE(4)===0x5400);
  assert.equal(text(summary),receiver.info.lastNavigation.summary);
  assert.ok(text(summary).length<=238);
  assert.equal(frames.at(-1).toString('hex'),'5aa5078200845a010002');
  const send=connection.send;frames.length=0;
  connection.send=async frame=>{
    if(frame[3]===0x82&&frame.readUInt16BE(4)===0x5400)throw Error('Falhou resumo');
    await send(frame);
  };
  await receiver.receive(open);
  assert.equal(receiver.info.lastNavigation.returned,false);
  assert.ok(!frames.some(frame=>frame[3]===0x82&&frame.readUInt16BE(4)===0x0084));
  connection.send=send;await receiver.receive(open);
  assert.equal(receiver.info.lastNavigation.returned,true);
  assert.equal(receiver.info.error,null);
  assert.equal(simulator.snapshot().active,false);
});
