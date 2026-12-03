const { definitions, validateInput } = require('./inputs');
const { performance } = require('node:perf_hooks');
const { profile, sample, formatMeasurements, applicationSeconds } = require('./measurement');
const settings = require('./settings');
const { modes } = require('./modes');

function createSimulator(timeZone = 'America/Sao_Paulo', monotonicNow = () => performance.now()) {
  let phase = 'idle', selectedMode = 'constant', scenario = 'healthy';
  let config = null, startedAt = 0, elapsed = 0, nextSample = 0;
  let discharge = null, finalReading = null, endReason = null, verdict = null;
  let ddStart = null, savedAt = null, communicationError = null;
  const selections = { darPi: false, dd: false };
  const inputs = Object.fromEntries(Object.keys(definitions).map(name => [name, {
    ...definitions[name], raw: '', value: null, text: '', error: null, receivedAt: null,
  }]));
  let measurements = { resistanceMOhm: null, resistancePercent: 0, voltageV: 0,
    currentUA: 0, elapsedSeconds: 0, remainingSeconds: 0 };
  let results = { dar: null, pi: null, dd: null, cap: null };
  let checkpoints = {}, history = [];
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const active = () => !['idle', 'finished'].includes(phase);
  function startBlock() {
    if (active()) return 'Aguarde o ensaio e a descarga terminarem';
    if (!Object.values(inputs).every(i => i.value !== null && !i.error)) return 'Confirme tensão, tempo e temperatura válidos';
    if (selections.darPi && inputs.duration.value < 600) return 'DAR/PI exige 600 s de ensaio; não há aceleração';
    if (!selections.darPi && inputs.duration.value > 10) return 'Sem DAR/PI, use tempo de 5 a 10 s';
    return null;
  }
  function status() {
    return ({ idle:'Aguardando', charging:'Carregando', ramping:'Em rampa', testing:'Em teste',
      ddCharging:'Carga DD', discharging:'Descarregando', finished: verdict || 'Finalizado' })[phase];
  }
  function record(t) {
    const row = { seconds: Number(t.toFixed(6)), phase, ...measurements };
    if (phase === 'finished') { row.voltageV = 0; row.currentUA = 0; }
    const last = history.at(-1);
    if (last && last.seconds === row.seconds && last.phase === row.phase) history[history.length - 1] = row;
    else history.push(row);
  }
  function beginDischarge(t, reason, result = null) {
    if (phase === 'discharging' || phase === 'finished') return;
    finalReading = { ...measurements };
    endReason = reason;
    verdict = result;
    discharge = { start: t, voltage: measurements.voltageV, current: measurements.currentUA,
      ddEligible: ddStart !== null && t - ddStart >= settings.ddChargeSeconds - 1e-7 && reason === 'completed' };
    phase = 'discharging';
  }
  function calculateRatios(t) {
    // Mesmos instantes reais desde o início do patamar alvo (ou do ensaio em Degraus).
    const origin = config.mode === 'steps' ? 0 : settings.chargeSeconds;
    for (const at of [30, 60, 600]) {
      if (t - origin >= at - 1e-7 && checkpoints[at] === undefined && measurements.resistanceMOhm !== null) {
        checkpoints[at] = measurements.resistanceMOhm;
      }
    }
    if (checkpoints[30] > 0 && checkpoints[60] > 0) results.dar = checkpoints[60] / checkpoints[30];
    if (checkpoints[60] > 0 && checkpoints[600] > 0) results.pi = checkpoints[600] / checkpoints[60];
  }
  function step(t) {
    if (!active()) return;
    elapsed = t;
    if (phase !== 'discharging') {
      const end = applicationSeconds(config);
      if (ddStart !== null && !selections.dd && t < end) ddStart = null;
      if (t >= end - 1e-7) {
        if (selections.dd) {
          if (ddStart === null) ddStart = end;
          phase = 'ddCharging';
          measurements = { ...measurements, ...sample(config, t, config.voltage, 0),
            elapsedSeconds: t, remainingSeconds: Math.max(0, ddStart + settings.ddChargeSeconds - t) };
          calculateRatios(Math.min(t, end));
          if (t >= ddStart + settings.ddChargeSeconds - 1e-7) beginDischarge(t, 'completed');
        } else {
          const endSample = sample(config, end, config.voltage, 0);
          measurements = { ...measurements, ...endSample, elapsedSeconds: t, remainingSeconds: 0 };
          calculateRatios(end);
          beginDischarge(t, 'completed');
        }
      } else {
        const p = profile(config, t);
        phase = p.phase;
        measurements = { ...measurements, ...sample(config, t, p.voltageV, p.slope),
          elapsedSeconds: t, remainingSeconds: p.remainingSeconds };
        calculateRatios(t);
      }
      if (measurements.currentUA >= settings.currentLimitUA && phase !== 'discharging') {
        beginDischarge(t, 'overcurrent', 'Reprovado');
      }
    }
    if (phase === 'discharging') {
      const dt = Math.max(0, t - discharge.start);
      const factor = dt >= settings.dischargeSeconds - 1e-7 ? 0 : Math.exp(-5 * dt / settings.dischargeSeconds);
      const voltageV = discharge.voltage * factor;
      // Corrente residual com sinal negativo indica sentido de descarga; não recalcula resistência.
      const currentUA = -settings.capacitanceUF * discharge.voltage * 5 / settings.dischargeSeconds * factor;
      measurements = { ...measurements, voltageV, currentUA, elapsedSeconds: t,
        remainingSeconds: Math.max(0, settings.dischargeSeconds - dt) };
      if (dt >= settings.dischargeSeconds - 1e-7) {
        if (selections.dd && discharge.ddEligible) {
          // Índice visual em 3 s, NÃO DD padronizado de 60 s.
          const residualUA = settings.capacitanceUF * discharge.voltage * 5 / settings.dischargeSeconds * Math.exp(-5);
          results.dd = discharge.voltage > 0 ? residualUA * 1000 / (discharge.voltage * settings.capacitanceUF) : null;
        }
        verdict ||= endReason === 'stopped' ? 'Cancelado' : endReason === 'serialLost' ? 'Falha serial'
          : finalReading.resistanceMOhm >= settings.passResistanceMOhm ? 'Aprovado' : 'Reprovado';
        phase = 'finished';
        // Apresentação de resultado final; a condição residual real simulada está separada na web.
        measurements = { ...finalReading, elapsedSeconds: t, remainingSeconds: 0 };
      }
    }
    record(t);
  }
  function advance() {
    if (!active()) return;
    const target = Math.max(elapsed, (monotonicNow() - startedAt) / 1000);
    // Grade determinística: ticks atrasados não pulam amostras/checkpoints/fases.
    while (active() && nextSample <= target + 1e-8) {
      step(Number(nextSample.toFixed(6)));
      nextSample = Number((nextSample + settings.historyStepSeconds).toFixed(6));
    }
  }
  const number = value => new Intl.NumberFormat('pt-BR', { useGrouping:false, maximumFractionDigits:2 }).format(value);
  function resultText() {
    const waiting = phase === 'finished' ? 'Indisponivel' : 'Aguardando';
    return {
      dar: selections.darPi && results.dar !== null ? number(results.dar) : waiting,
      pi: selections.darPi && results.pi !== null ? number(results.pi) : waiting,
      dd: selections.dd && results.dd !== null ? number(results.dd) : waiting,
      cap: results.cap === null ? 'Aguardando' : `${number(results.cap)} uF`,
    };
  }
  return {
    selectMode(name) {
      advance();
      if (active()) throw new Error('Modo bloqueado durante ensaio/descarga');
      if (!Object.hasOwn(modes, name)) throw new Error('Modo desconhecido');
      selectedMode = name;
    },
    setScenario(name) {
      advance();
      if (active()) throw new Error('Cenário bloqueado durante ensaio/descarga');
      if (!['healthy','failed'].includes(name)) throw new Error('Cenário desconhecido');
      scenario = name;
    },
    toggleSelection(name) {
      advance();
      if (!Object.hasOwn(selections, name)) throw new Error('Seleção desconhecida');
      selections[name] = !selections[name];
      // Habilitar DD durante a descarga não inventa a carga necessária.
    },
    receiveInput(name, raw, decodingError = null) {
      advance();
      if (active()) throw new Error('Parâmetros bloqueados durante ensaio/descarga');
      if (!inputs[name]) throw new Error('Campo desconhecido');
      const input = inputs[name];
      Object.assign(input, { raw, receivedAt:new Date().toISOString(), value:null, text:'', error:null });
      try {
        if (decodingError) throw new Error(decodingError);
        Object.assign(input, validateInput(name, raw));
      } catch (error) { input.error = error.message; }
      return { ...input };
    },
    start() {
      advance();
      const blocked = startBlock();
      if (blocked) throw new Error(blocked);
      config = { ...Object.fromEntries(Object.entries(inputs).map(([name,i]) => [name,i.value])),
        mode:selectedMode, scenario, capacitanceUF:settings.capacitanceUF,
        initialSelections:{ ...selections } };
      startedAt = monotonicNow(); elapsed = 0; nextSample = 0; ddStart = null;
      endReason = null; verdict = null; savedAt = null; communicationError = null;
      results = { dar:null, pi:null, dd:null, cap:settings.capacitanceUF };
      checkpoints = {}; history = []; discharge = null; finalReading = null;
      phase = selectedMode === 'steps' ? 'testing' : selectedMode === 'ramp' ? 'ramping' : 'charging';
      advance();
    },
    stop() {
      advance();
      if (active() && phase !== 'discharging') {
        beginDischarge(elapsed, 'stopped');
        step(elapsed);
      }
    },
    communicationLost(message = 'Comunicação serial perdida') {
      advance(); communicationError = message;
      if (active() && phase !== 'discharging') { beginDischarge(elapsed, 'serialLost'); step(elapsed); }
      else if (phase === 'discharging') { endReason = 'serialLost'; verdict = 'Falha serial'; }
    },
    save() { savedAt = new Date().toISOString(); },
    history() { advance(); return structuredClone(history); },
    captureGraph() {
      advance();
      return { history: structuredClone(history), configuration: config && structuredClone(config),
        reading: { ...(finalReading || measurements) }, active: active(), status: status() };
    },
    snapshot(now = new Date()) {
      advance();
      return {
        status:status(), phase, active:active(), locked:active(), clock:formatter.format(now), timeZone,
        ready:!startBlock(), startBlock:startBlock(), scenario, mode:{ ...modes[selectedMode] },
        selections:{ ...selections }, inputs:structuredClone(inputs), testConfiguration:config && structuredClone(config),
        measurements:{ ...measurements }, measurementText:formatMeasurements(measurements),
        results:{ ...results }, resultText:resultText(), endReason, verdict, savedAt, communicationError,
        residual:phase === 'finished' ? { voltageV:0, currentUA:0 } : { voltageV:measurements.voltageV, currentUA:measurements.currentUA },
        historyCount:history.length, ddDemonstrative:true, currentLimitUA:settings.currentLimitUA,
        qualification:'Cenário demonstrativo: aprovação por resistência final >= 100 MOhm e sem sobrecorrente; não é laudo.',
      };
    },
  };
}
module.exports = { createSimulator };
