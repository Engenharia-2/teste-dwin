const settings = require('./settings');

function applicationSeconds(config) {
  return config.duration + (config.mode === 'steps' ? 0 : settings.chargeSeconds);
}

function profile(config, t) {
  const end = applicationSeconds(config);
  if (t >= end) return { phase: 'applicationEnd', voltageV: config.voltage, remainingSeconds: 0 };
  if (config.mode === 'steps') {
    const level = Math.min(3, Math.floor(t / (config.duration / 3)) + 1);
    return { phase: 'testing', voltageV: config.voltage * level / 3, remainingSeconds: end - t,
      step: level, slope: 0 };
  }
  if (t < settings.chargeSeconds) return {
    phase: config.mode === 'ramp' ? 'ramping' : 'charging',
    voltageV: config.voltage * t / settings.chargeSeconds,
    slope: config.voltage / settings.chargeSeconds,
    // Constante: contador de manutenção só começa no alvo; Rampa: total restante.
    remainingSeconds: config.mode === 'constant' ? config.duration : end - t,
  };
  return { phase: 'testing', voltageV: config.voltage, slope: 0, remainingSeconds: end - t };
}

function sample(config, t, voltage, slope = 0) {
  const target = voltage ?? profile(config, t).voltageV;
  const ripple = 1 + 0.004 * Math.sin(2.1 * t);
  let leakageR = 600;
  const faultAt = config.mode === 'steps' ? config.duration * 2 / 3 : settings.chargeSeconds + config.duration * 0.5;
  if (config.scenario === 'failed' && t >= faultAt) leakageR = 0.8; // fuga elevada -> limite 1 mA.
  const leakageUA = target / leakageR;
  const absorptionUA = target / 120 * Math.exp(-t / 100);
  const capacitiveUA = settings.capacitanceUF * slope;
  // Transitório após cada salto, representando carga finita (não impulso infinito).
  let stepUA = 0;
  if (config.mode === 'steps') {
    const interval = config.duration / 3;
    // Depois do terceiro nível não há outro salto (inclusive durante Carga DD).
    const local = t - Math.min(2, Math.floor(t / interval)) * interval;
    stepUA = settings.capacitanceUF * (config.voltage / 3) / 0.2 * Math.exp(-local / 0.2);
  }
  const currentUA = Math.max(0, (leakageUA + absorptionUA + capacitiveUA + stepUA) * ripple);
  const resistanceMOhm = target > 0 && currentUA > 0 ? target / currentUA : null;
  return { voltageV: target, currentUA, resistanceMOhm,
    resistancePercent: resistanceMOhm === null ? 0 : Math.max(0, Math.min(100, Math.round(100 * resistanceMOhm / settings.barMaxMOhm))) };
}

function formatMeasurements(values) {
  const number = (value, digits) => new Intl.NumberFormat('pt-BR', {
    useGrouping: false, maximumFractionDigits: digits,
  }).format(value);
  return {
    resistance: values.resistanceMOhm === null ? '-- MOhm' : `${number(values.resistanceMOhm, 2)} MOhm`,
    testVoltage: `${number(values.voltageV, 2)} V`,
    remainingTime: `${Math.max(0, Math.ceil(values.remainingSeconds - 1e-8))} s`,
    current: `${number(values.currentUA, 2)} uA`,
  };
}
module.exports = { profile, sample, formatMeasurements, applicationSeconds };
