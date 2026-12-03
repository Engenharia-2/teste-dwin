require('./config/load-env');
const { createConnection } = require('./dwin/serial');
const { createSimulator } = require('./simulator/state');
const { createDisplay } = require('./services/display');
const { createApp } = require('./web/app');
const { createInputReceiver } = require('./services/inputs');
const { createCommunicationMonitor } = require('./services/communication');

async function main() {
  const portNumber = Number(process.env.PORT || 3000);
  if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) throw new Error('PORT inválida');
  const connection = createConnection(process.argv.includes('--mock') ? null : process.env.DWIN_PORT);
  const simulator = createSimulator(process.env.TZ_SIMULATOR || 'America/Sao_Paulo');
  connection.onFault(message => simulator.communicationLost(message));
  const display = createDisplay(connection);
  const receiver = createInputReceiver(simulator, display);
  const monitor = createCommunicationMonitor(simulator, connection);
  connection.onFrame(frame => { void receiver.receive(frame); });
  const server = createApp(simulator, connection, display, receiver).listen(portNumber, '127.0.0.1');
  server.on('error', error => { console.error(error.message); process.exit(1); });
  await connection.open();
  await display.mode(simulator.snapshot());
  await display.selections(simulator.snapshot());
  await display.publish(simulator.snapshot());
  console.log(`Simulador: http://127.0.0.1:${portNumber}`);
  console.log(connection.info.mode === 'demo' ? 'Modo demonstração: nenhuma serial será acessada.' : `Serial: ${connection.info.path}, 115200 8N1`);
  if (connection.info.error) console.error(connection.info.error);
  let closing = false;
  let timer;
  async function tick() {
    const state = simulator.snapshot();
    monitor.check();
    const sent = await display.publish(state);
    monitor.check(sent);
    await display.mode(simulator.snapshot());
    await display.selections(simulator.snapshot());
    if (!closing) timer = setTimeout(tick, 250);
  }
  timer = setTimeout(tick, 250);
  async function shutdown() {
    if (closing) return;
    closing = true;
    clearTimeout(timer);
    server.close();
    await connection.close();
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
