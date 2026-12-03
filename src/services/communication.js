function createCommunicationMonitor(simulator, connection, now = () => Date.now()) {
  let activeSince = null;
  return {
    check(writeSucceeded = true) {
      const state = simulator.snapshot();
      if (state.active && activeSince === null) activeSince = now();
      if (!state.active) activeSince = null;
      if (connection.info.mode !== 'serial' || !state.active) return;
      const lastResponse = Math.max(activeSince ?? 0, connection.info.lastRxAt ?? 0);
      if (!writeSucceeded || !connection.info.connected || now() - lastResponse > 3000) {
        simulator.communicationLost(connection.info.error || 'DWIN sem resposta por 3 s; verificar ACK/retorno serial');
      }
    },
  };
}
module.exports = { createCommunicationMonitor };
