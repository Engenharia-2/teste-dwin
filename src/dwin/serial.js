const { SerialPort } = require('serialport');
const { createParser } = require('./protocol');

function createConnection(path, Port = SerialPort) {
  const listeners = new Set();
  const faultListeners = new Set();
  const fault = error => { info.error = error.message; for (const listener of faultListeners) listener(error.message); };
  const info = { mode: path ? 'serial' : 'demo', path: path || null,
    connected: false, error: null, lastWrite: null, lastRx: null, lastRxAt: null };
  const port = path ? new Port({ path, baudRate: 115200, dataBits: 8,
    stopBits: 1, parity: 'none', autoOpen: false }) : null;
  if (port) {
    port.on('data', createParser(frame => {
      info.lastRx = frame.toString('hex');
      info.lastRxAt = Date.now();
      for (const listener of listeners) listener(frame);
    }));
    port.on('error', fault);
    port.on('close', () => { info.connected = false; fault(new Error('Porta serial desconectada')); });
  }
  return {
    info,
    onFault(listener) { faultListeners.add(listener); return () => faultListeners.delete(listener); },
    onFrame(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async open() {
      if (!port) return;
      await new Promise(resolve => port.open(error => {
        info.connected = !error;
        info.error = error ? error.message : null;
        resolve();
      }));
    },
    async send(frame) {
      if (!port) return;
      if (!port.isOpen) throw new Error(info.error || 'Porta serial desconectada');
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Tempo limite de escrita serial')), 2000);
        const done = error => { clearTimeout(timeout); error ? reject(error) : resolve(); };
        port.write(frame, error => {
          if (error) return done(error);
          port.drain(done);
        });
      });
      info.lastWrite = new Date().toISOString();
      info.error = null;
    },
    async close() {
      if (port?.isOpen) await new Promise(resolve => port.close(resolve));
    },
  };
}
module.exports = { createConnection };
