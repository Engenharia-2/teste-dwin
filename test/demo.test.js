const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSimulator } = require('../src/simulator/state');
const { createApp } = require('../src/web/app');
const { createDisplay } = require('../src/services/display');
const { createCommunicationMonitor } = require('../src/services/communication');
const { createInputReceiver } = require('../src/services/inputs');
const { createConnection } = require('../src/dwin/serial');
const { EventEmitter } = require('node:events');

test('HTTP demo: entradas, cenário, Start, bloqueio, histórico completo e Save somente visual', async t=>{
  let ms=0;
  const simulator=createSimulator('America/Sao_Paulo',()=>ms);
  const connection={info:{mode:'demo'},async send(){}};
  const display=createDisplay(connection);
  const server=createApp(simulator,connection,display).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base=`http://127.0.0.1:${server.address().port}`;
  const post=(path,body)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post('/api/scenario',{scenario:'failed'})).status,200);
  const applied=await (await post('/api/demo',{voltage:5000,duration:10,temperature:25,mode:'steps',darPi:false,dd:false})).json();
  assert.equal(applied.ready,true);
  await post('/api/start');ms=1000;
  assert.equal((await post('/api/scenario',{scenario:'healthy'})).status,409);
  ms=30000;
  const done=await (await fetch(base+'/api/state')).json();assert.equal(done.status,'Reprovado');
  const history=await (await fetch(base+'/api/history')).json();assert.ok(history.samples.length>50);
  assert.ok(history.samples.some(row=>row.phase==='discharging'));
  const saved=await (await post('/api/save')).json();assert.ok(saved.savedAt);
  assert.equal(saved.testConfiguration.mode,'steps');
  assert.equal((await fetch(base+'/api/state')).status,200);
});

test('watchdog: ausência de resposta, falha de escrita, demo sem falso corte',()=>{
  for(const reason of ['timeout','write','closed']) {
    let ms=0;const s=createSimulator('America/Sao_Paulo',()=>ms);
    for(const [key,value] of [['voltage','5000'],['duration','10'],['temperature','25']])s.receiveInput(key,value);
    const c={info:{mode:'serial',connected:true,lastRxAt:null}};
    const monitor=createCommunicationMonitor(s,c,()=>ms);s.start();monitor.check();ms=1000;monitor.check();
    assert.equal(s.snapshot().active,true);
    if(reason==='timeout')ms=3100;
    if(reason==='closed')c.info.connected=false;
    monitor.check(reason!=='write');assert.equal(s.snapshot().phase,'discharging');
    ms+=4000;assert.equal(s.snapshot().status,'Falha serial');
  }
  const demo=createSimulator();
  for(const [k,v] of [['voltage','5000'],['duration','10'],['temperature','25']])demo.receiveInput(k,v);
  demo.start();createCommunicationMonitor(demo,{info:{mode:'demo'}},()=>999999).check(false);
  assert.notEqual(demo.snapshot().phase,'discharging');
});

test('eventos físicos: Save, modo e parâmetros rejeitados são restaurados; close serial notifica',async()=>{
  const s=createSimulator();for(const [k,v] of [['voltage','5000'],['duration','10'],['temperature','25']])s.receiveInput(k,v);
  const written=[];const display=createDisplay({info:{},async send(f){written.push(f);}});
  const receiver=createInputReceiver(s,display);
  await receiver.receive(Buffer.from('5aa506834000010001','hex'));assert.ok(s.snapshot().savedAt);
  s.start();await receiver.receive(Buffer.from('5aa506833010010002','hex'));
  assert.equal(s.snapshot().mode.name,'constant');assert.equal(written.at(-1).readUInt16BE(4),0x3000);
  let port;
  class FakePort extends EventEmitter { constructor(){super();port=this;} open(cb){this.isOpen=true;cb();}close(cb){this.isOpen=false;this.emit('close');cb();} }
  const connection=createConnection('TEST',FakePort);let notified=false;connection.onFault(()=>{notified=true;});await connection.open();
  port.emit('data',Buffer.from('5aa503824f4b','hex'));assert.ok(connection.info.lastRxAt);
  await connection.close();assert.equal(notified,true);
});
