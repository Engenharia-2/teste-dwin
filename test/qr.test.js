const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createQrCapture, selectQrPoints } = require('../src/simulator/qr');
const { decodeQrParts, encodePoints } = require('../src/simulator/qr-codec');
const { createSimulator } = require('../src/simulator/state');
const { createInputReceiver } = require('../src/services/inputs');
const { createDisplay } = require('../src/services/display');
const { createParser, writeQrText } = require('../src/dwin/protocol');
const fields = require('../src/dwin/vp-map');

const open = Buffer.from('5aa506834020014020','hex');
const action = key => Buffer.from(`5aa50683409001000${key}`,'hex');
function setup() {
  let now = 0;
  const simulator = createSimulator('UTC', () => now);
  const frames = [];
  const connection = { info: { mode:'demo' }, async send(frame) { frames.push(frame); } };
  const display = createDisplay(connection);
  return { simulator, frames, connection, display, receiver:createInputReceiver(simulator, display),
    advance(ms) { now = ms; } };
}
function start(simulator, seconds = '10') {
  for (const [key,value] of [['voltage','5000'],['duration',seconds],['temperature','25']]) simulator.receiveInput(key,value);
  if (seconds === '600') simulator.toggleSelection('darPi');
  simulator.start();
}
function decodeQr(frames) {
  const memory = Buffer.alloc(fields.qrContent.bytes,0xff);
  for (const frame of frames) {
    if (frame[3] !== 0x82) continue;
    const offset = (frame.readUInt16BE(4) - fields.qrContent.vp) * 2;
    if (offset >= 0 && offset + frame.length - 6 <= memory.length) frame.subarray(6).copy(memory,offset);
  }
  const end = memory.indexOf(Buffer.from([0xff,0xff]));
  return memory.subarray(0,end < 0 ? memory.length : end).toString('ascii');
}

test('QR seleciona leituras reais a cada1s, inclui última e preserva sinal/decimais', () => {
  const history = Array.from({length:26},(_,i)=>({seconds:i/10,currentUA:-i/3,voltageV:5000}));
  history.push({seconds:2.5,currentUA:0,voltageV:0});
  const before = structuredClone(history);
  const selected = selectQrPoints(history);
  assert.deepEqual(selected.map(p=>p.seconds),[0,1,2,2.5]);
  assert.equal(selected.at(-1).voltageV,0);
  const capture = createQrCapture(history,'0123456789abcdef');
  assert.deepEqual(decodeQrParts(capture.pages).points,[
    {seconds:0,currentUA:0,voltageV:5000}, {seconds:1,currentUA:-3.33,voltageV:5000},
    {seconds:2,currentUA:-6.67,voltageV:5000}, {seconds:2.5,currentUA:0,voltageV:0},
  ]);
  assert.deepEqual(history,before);
  assert.deepEqual(createQrCapture([]).pages,[]);
  assert.throws(()=>selectQrPoints([{seconds:0,currentUA:NaN,voltageV:0}]));
});

test('QR pagina ensaio longo: cabeçalho, limite450, ordem e cobertura integral da seleção', () => {
  let seed = 123;
  const random = () => { seed = (Math.imul(seed,1664525)+1013904223) >>> 0; return seed; };
  const history = Array.from({length:6101},(_,i)=>({seconds:i/10,
    currentUA:(random()%200000-100000)/100,voltageV:(random()%1000000)/100}));
  const capture = createQrCapture(history,'0123456789abcdef');
  assert.equal(capture.pointCount,611);
  assert.ok(capture.pages.length > 9);
  capture.pages.forEach((page,index)=>{
    assert.ok(Buffer.byteLength(page,'ascii') <= 450);
    assert.equal(page.length % 2,0);
    assert.ok(page.startsWith(`MG2|0123456789abcdef|${index+1}/${capture.pages.length}|`));
    assert.ok(/^[\x20-\x7e]*$/.test(page));
  });
  const decoded = decodeQrParts([...capture.pages].reverse());
  assert.deepEqual(decoded.points,selectQrPoints(history));
  assert.equal(decoded.points.length,611);
});

test('MG2 recupera quantização MG1, frações de tempo e valores negativos sem perda adicional', () => {
  const history = [
    {seconds:0,currentUA:-0.125,voltageV:0},
    {seconds:1,currentUA:32.125,voltageV:999.995},
    {seconds:1.37,currentUA:-123.456,voltageV:13.125},
  ];
  const capture = createQrCapture(history);
  const decoded = decodeQrParts(capture.pages);
  assert.deepEqual(decoded.points,history.map(row=>Object.fromEntries(
    Object.entries(row).map(([key,value])=>[key,Number(value.toFixed(2))]))));
  assert.throws(()=>encodePoints([{seconds:0,currentUA:Infinity,voltageV:1}]));
  assert.throws(()=>encodePoints([{seconds:-1,currentUA:1,voltageV:1}]));
  assert.throws(()=>encodePoints([{seconds:0,currentUA:1e100,voltageV:1}]));
});

test('MG2 rejeita ausência, mistura, duplicata conflitante e corrupção; aceita repetição idêntica', () => {
  const history=Array.from({length:1000},(_,i)=>({seconds:i,currentUA:Math.sin(i)*200,voltageV:Math.cos(i)*1000}));
  const capture=createQrCapture(history);
  assert.ok(capture.pages.length>1);
  assert.deepEqual(decodeQrParts([...capture.pages,capture.pages[0]]),decodeQrParts(capture.pages));
  assert.throws(()=>decodeQrParts(capture.pages.slice(1)),/incompletas/);
  const changed=capture.pages[0].trimEnd().slice(0,-1)+'A';
  assert.throws(()=>decodeQrParts([capture.pages[0],changed,...capture.pages.slice(1)]),/duplicada/);
  assert.throws(()=>decodeQrParts([changed,...capture.pages.slice(1)]));
  const other=createQrCapture(history);
  assert.throws(()=>decodeQrParts([other.pages[0],...capture.pages.slice(1)]),/diferentes/);
  assert.throws(()=>decodeQrParts(['MG1;ID=test']));
});

test('decodificador CLI recebe partes escaneadas e retorna JSON', () => {
  const { spawnSync } = require('node:child_process');
  const path = require('node:path');
  const capture=createQrCapture([{seconds:0,currentUA:1.25,voltageV:500}]);
  const result=spawnSync(process.execPath,[path.join(__dirname,'../scripts/decode-qr.js'),'-'],
    {input:capture.pages.join('\r\n'),encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),decodeQrParts(capture.pages));
});

test('QR escreve452 bytes em frames válidos, terminador alinhado e sem sobras de parte longa', () => {
  const payload = 'X'.repeat(449);
  const frames = writeQrText(fields.qrContent,payload);
  assert.equal(frames.length,3);
  assert.equal(frames[0].toString('hex'),'5aa505825200ffff');
  assert.equal(frames[1].readUInt16BE(4),0x527e);
  assert.equal(frames[2].readUInt16BE(4),0x5200);
  assert.ok(frames.every(f=>f[2]===f.length-3 && f.length<=258));
  assert.equal(decodeQr(frames),payload+' ');
  assert.equal(decodeQr([...frames,...writeQrText(fields.qrContent,'abc')]),'abc ');
  assert.throws(()=>writeQrText(fields.qrContent,'x'.repeat(451)));
  assert.throws(()=>writeQrText(fields.qrContent,'Tensão'));
});

test('QR evento fragmentado abre vazio; setas respeitam extremos e captura fica estável', async () => {
  const { simulator, frames, receiver, advance } = setup();
  const jobs=[]; const parser=createParser(frame=>jobs.push(receiver.receive(frame)));
  for (const byte of open) parser(Buffer.from([byte]));
  await Promise.all(jobs);
  assert.equal(receiver.info.qr.position,'Sem ensaio');
  assert.equal(decodeQr(frames),'');
  assert.equal(frames.at(-1).toString('hex'),'5aa5078200845a010003');
  start(simulator,'600'); advance(590000);
  await receiver.receive(open);
  const id = receiver.info.qr.id, total=receiver.info.qr.total;
  assert.ok(total>=2);
  await receiver.receive(action(1));
  assert.equal(receiver.info.qr.part,1);
  advance(610000);
  const count=receiver.info.qr.pointCount;
  await receiver.receive(action(2));
  assert.equal(receiver.info.qr.id,id);
  assert.equal(receiver.info.qr.pointCount,count);
  assert.equal(receiver.info.qr.part,2);
  for(let i=0;i<total+1;i++) await receiver.receive(action(2));
  assert.equal(receiver.info.qr.part,total);
  assert.equal(decodeQr(frames),receiver.info.qr.payload);
  await receiver.receive(action(3));
  assert.equal(frames.at(-1).toString('hex'),'5aa5078200845a010000');
  await receiver.receive(open);
  assert.notEqual(receiver.info.qr.id,id);
  assert.ok(receiver.info.qr.pointCount>count);
  assert.equal(receiver.info.qr.part,1);
});

test('QR rejeita eventos inválidos, não confirma parte com falha e serializa transferência', async () => {
  const { simulator, frames, connection, display, receiver, advance } = setup();
  for (const hex of ['5aa506834020010001','5aa5088340900200010002','5aa506834090010004']) {
    await receiver.receive(Buffer.from(hex,'hex'));
  }
  await receiver.receive(action(2));
  assert.equal(frames.length,0);
  start(simulator,'600'); advance(610000);
  await receiver.receive(open);
  assert.ok(receiver.info.qr.total>1);
  const send = connection.send;
  connection.send=async()=>{throw new Error('Serial indisponível');};
  await receiver.receive(action(2));
  assert.equal(receiver.info.qr.returned,false);
  connection.send=send;
  frames.length=0;
  await receiver.receive(action(2));
  assert.equal(receiver.info.qr.part,2);
  assert.equal(receiver.info.qr.returned,true);
  assert.equal(receiver.info.error,null);
  assert.equal(decodeQr(frames),receiver.info.qr.payload);
  frames.length=0;
  const qr=display.qr(receiver.info.qr.payload,receiver.info.qr.position,true);
  const publish=display.publish(simulator.snapshot());
  await Promise.all([qr,publish]);
  assert.equal(frames[4].toString('hex'),'5aa5078200845a010003');
  assert.equal(frames[5].readUInt16BE(4),0x2000);
});
