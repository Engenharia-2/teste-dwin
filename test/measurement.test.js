const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSimulator } = require('../src/simulator/state');
const { profile, sample } = require('../src/simulator/measurement');
const { createDisplay } = require('../src/services/display');

function fixture(mode='constant', duration='10', scenario='healthy') {
  let ms=0;
  const simulator=createSimulator('America/Sao_Paulo',()=>ms);
  simulator.selectMode(mode);simulator.setScenario(scenario);
  for(const [name,value] of [['voltage','5000'],['duration',duration],['temperature','25']]) simulator.receiveInput(name,value);
  return {simulator,time(seconds){ms=seconds*1000;return simulator.snapshot();}};
}

test('perfis: carga 5s, rampa linear e três patamares iguais; contadores diferentes',()=>{
  const c={voltage:6000,duration:9,mode:'constant'};
  assert.equal(profile(c,2.5).voltageV,3000);
  assert.equal(profile(c,2.5).remainingSeconds,9);
  assert.equal(profile({...c,mode:'ramp'},2.5).remainingSeconds,11.5);
  assert.equal(profile(c,5).voltageV,6000);
  for(const [t,v] of [[0,2000],[2.9,2000],[3,4000],[6,6000],[8.9,6000]]) {
    assert.equal(profile({...c,mode:'steps'},t).voltageV,v);
  }
});

test('correntes coerentes com R aparente, corrente capacitiva e cenário saudável em centenas de MOhm',()=>{
  const c={voltage:5000,duration:10,mode:'constant',scenario:'healthy'};
  const transient=sample(c,2,2000,1000), steady=sample(c,2,2000,0);
  assert.ok(transient.currentUA>steady.currentUA);
  const final=sample(c,15,5000,0);
  assert.ok(final.resistanceMOhm>100 && final.resistanceMOhm<1000);
  assert.ok(Math.abs(final.currentUA*final.resistanceMOhm-5000)<1e-8);
});

test('ensaio saudável: carga, manutenção, descarga residual e retenção da leitura final',()=>{
  const {simulator:s,time}=fixture();s.start();
  assert.equal(time(0).status,'Carregando');
  assert.equal(time(2.5).measurements.voltageV,2500);
  assert.equal(time(2.5).measurementText.remainingTime,'10 s');
  assert.equal(time(5).status,'Em teste');
  assert.equal(time(9).measurementText.remainingTime,'6 s');
  const d=time(15);assert.equal(d.status,'Descarregando');
  const mid=time(16);assert.ok(mid.measurements.voltageV>0 && mid.measurements.voltageV<5000);
  assert.ok(mid.measurements.currentUA<0);assert.throws(()=>s.start());
  const end=time(18);assert.equal(end.status,'Aprovado');
  assert.equal(end.measurements.voltageV,5000);assert.equal(end.residual.voltageV,0);
  assert.equal(end.measurements.remainingSeconds,0);
  assert.deepEqual(time(30).measurements,end.measurements);
  assert.equal(s.history().at(-1).voltageV,0);
});

test('ticks atrasados preservam histórico de todo ensaio e equivalem a ticks frequentes',()=>{
  const slow=fixture('steps','9'),fast=fixture('steps','9');slow.simulator.start();fast.simulator.start();
  for(let t=0;t<=12;t+=0.1)fast.time(t);
  fast.time(12);
  const end=slow.time(50);
  assert.equal(end.status,'Aprovado');
  assert.deepEqual(slow.simulator.history(),fast.simulator.history());
  assert.ok(end.historyCount>=120);
});

test('falha por fuga atinge 1mA, inicia descarga e reprova em todos os modos',()=>{
  for(const mode of ['constant','ramp','steps']) {
    const {simulator:s,time}=fixture(mode,'10','failed');s.start();const end=time(30);
    assert.equal(end.status,'Reprovado');assert.equal(end.endReason,'overcurrent');
    assert.ok(end.measurements.currentUA>=1000);
    assert.ok(s.history().some(row=>row.phase==='discharging'));
  }
});

test('Stop e perda de comunicação descarregam, bloqueiam parâmetros e não aceitam Start',()=>{
  for(const action of ['stop','communicationLost']) {
    const {simulator:s,time}=fixture();s.start();time(7);s[action]();
    assert.equal(s.snapshot().phase,'discharging');
    assert.throws(()=>s.receiveInput('voltage','9000'));assert.throws(()=>s.selectMode('steps'));assert.throws(()=>s.start());
    const end=time(10);assert.equal(end.status,action==='stop'?'Cancelado':'Falha serial');
    s.receiveInput('voltage','9000');s.start();assert.equal(s.snapshot().testConfiguration.voltage,9000);
  }
});

test('DAR/PI: bloqueio inicial em 10s, cálculo real em 30/60/600s sem aceleração',()=>{
  const {simulator:s,time}=fixture('constant','600');s.toggleSelection('darPi');s.start();
  assert.equal(time(34).resultText.dar,'Aguardando');
  time(35);assert.equal(time(64).results.dar,null);
  const dar=time(65);assert.ok(dar.results.dar>0);assert.equal(dar.results.pi,null);
  const pi=time(605);assert.ok(pi.results.pi>1);assert.equal(pi.phase,'discharging');
  assert.equal(time(608).phase,'finished');
  const short=fixture();short.simulator.toggleSelection('darPi');assert.throws(()=>short.simulator.start(),/600/);
});

test('DD: sequência própria, coexistência e índice apenas demonstrativo após 3s de descarga',()=>{
  const {simulator:s,time}=fixture();s.toggleSelection('dd');s.start();
  assert.equal(time(15).phase,'ddCharging');assert.equal(time(19).resultText.dd,'Aguardando');
  assert.equal(time(20).phase,'discharging');assert.equal(time(22).results.dd,null);
  const end=time(23);assert.ok(end.results.dd>0);assert.equal(end.ddDemonstrative,true);
  assert.equal(end.results.cap,0.01);
  const late=fixture();late.simulator.start();late.time(15);late.simulator.toggleSelection('dd');
  assert.equal(late.time(18).results.dd,null);
});

test('ativação durante ensaio não inventa índices nem muda parâmetros; visibilidade segue botões',()=>{
  const {simulator:s,time}=fixture();s.start();time(7);s.toggleSelection('darPi');s.toggleSelection('dd');
  assert.deepEqual(s.snapshot().selections,{darPi:true,dd:true});
  const end=time(23);assert.equal(end.resultText.pi,'Indisponivel');assert.ok(end.results.dd>0);
  assert.equal(end.testConfiguration.initialSelections.darPi,false);
});

test('publicação inclui resultados como texto com no máximo duas casas e sem tocar SP dos rótulos',async()=>{
  const {simulator:s,time}=fixture();s.start();time(6);
  const frames=[];const display=createDisplay({info:{},async send(frame){frames.push(frame);}});
  await display.publish(s.snapshot());
  assert.deepEqual(frames.map(f=>f.readUInt16BE(4)),[0x2000,0x2010,0x2020,0x2030,0x2040,0x2050,0x2060,0x2070,0x2080,0x1000,0x1010]);
  for(const frame of frames.filter(f=>f.length===30))assert.ok(frame.subarray(6).includes(0xff));
  assert.match(frames[5].subarray(6).toString('ascii'),/^Aguardando/);
});
