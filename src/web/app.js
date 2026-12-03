const express = require('express');
const path = require('node:path');

function createApp(simulator, connection, display, receiver = null) {
  const app = express();
  const snapshot = () => ({ ...simulator.snapshot(), connection: { ...connection.info }, reception: receiver?.info || null });
  app.use(express.static(path.join(__dirname, 'public')));
  app.use(express.json({ limit:'8kb' }));
  app.get('/api/state', (req, res) => { res.set('Cache-Control', 'no-store'); res.json(snapshot()); });
  app.get('/api/history', (req, res) => { res.set('Cache-Control','no-store'); res.json({ configuration:simulator.snapshot().testConfiguration, samples:simulator.history() }); });
  app.post('/api/scenario', (req, res) => {
    try { simulator.setScenario(req.body?.scenario); res.json(snapshot()); }
    catch(error) { res.status(409).json({ ...snapshot(), error:error.message }); }
  });
  app.post('/api/demo', (req, res) => {
    if (connection.info.mode !== 'demo') return res.status(403).json({ error:'Entradas web disponíveis somente no modo demo' });
    try {
      const { voltage, duration, temperature, mode, darPi, dd } = req.body || {};
      if (simulator.snapshot().active) throw new Error('Aguarde a descarga terminar');
      if (!['constant','ramp','steps'].includes(mode) || typeof darPi !== 'boolean' || typeof dd !== 'boolean') throw new Error('Configuração demo inválida');
      simulator.selectMode(mode);
      for (const [name,value] of Object.entries({voltage,duration,temperature})) simulator.receiveInput(name,String(value ?? ''));
      const selections = simulator.snapshot().selections;
      for (const [name,value] of Object.entries({darPi,dd})) if (selections[name] !== value) simulator.toggleSelection(name);
      res.json(snapshot());
    } catch(error) { res.status(409).json({ ...snapshot(), error:error.message }); }
  });
  for (const action of ['start', 'stop', 'save']) {
    app.post(`/api/${action}`, async (req, res) => {
      if (action === 'start' && connection.info.mode === 'serial' && connection.info.connected === false) {
        return res.status(409).json({ ...snapshot(), error:'Conecte a DWIN antes de iniciar' });
      }
      try { simulator[action](); }
      catch (error) { return res.status(409).json({ ...snapshot(), error: error.message }); }
      const sent = await display.publish(simulator.snapshot());
      res.json({ ...snapshot(), sent: connection.info.mode === 'serial' && sent });
    });
  }
  return app;
}
module.exports = { createApp };
