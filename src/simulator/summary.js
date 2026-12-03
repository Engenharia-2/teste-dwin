const { modes } = require('./modes');

function formatGraphSummary(capture) {
  const { history, configuration: config, reading } = capture;
  if (!history.length || !config) return 'Sem ensaio';
  const number = (value, fixed = false) => Number.isFinite(value)
    ? new Intl.NumberFormat('pt-BR', { useGrouping: false,
      minimumFractionDigits: fixed ? 2 : 0, maximumFractionDigits: 2 }).format(value) : '--';
  const total = Math.max(0, history.at(-1).seconds - history[0].seconds);
  return [
    capture.active ? 'Resultado parcial' : `Resultado: ${capture.status}`,
    `Modo: ${modes[config.mode].label}`,
    `R final: ${number(reading.resistanceMOhm, true)} MOhm`,
    `Tensao final: ${number(reading.voltageV)} V`,
    `Corrente final: ${number(reading.currentUA, true)} uA`,
    `Configurado: ${number(config.duration)} s`,
    `Tempo total: ${number(total)} s`,
    `Temperatura: ${number(config.temperature)} C`,
  ].join('\r\n');
}
module.exports = { formatGraphSummary };
