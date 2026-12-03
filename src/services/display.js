const fields = require('../dwin/vp-map');
const { writeText, writeMultilineText, writeVP, writeQrText, switchPage, clearCurve, writeCurve } = require('../dwin/protocol');
const { setTimeout: delay } = require('node:timers/promises');

function createDisplay(connection) {
  let pending = Promise.resolve();
  function enqueue(operation) {
    pending = pending.then(async () => {
      try {
        await operation();
        return true;
      } catch (error) {
        connection.info.error = error.message;
        return false;
      }
    });
    return pending;
  }
  function send(fieldsToWrite) {
    return enqueue(async () => {
      for (const [field, value] of fieldsToWrite) {
        await connection.send(field.type === 'word' ? writeVP(field.vp, value) : writeText(field, value));
      }
    });
  }
  return {
    page(page) { return enqueue(() => connection.send(switchPage(page))); },
    qr(text, position, openPage = false) {
      return enqueue(async () => {
        for (const frame of writeQrText(fields.qrContent, text)) await connection.send(frame);
        await connection.send(writeText(fields.qrPosition, position));
        if (openPage) await connection.send(switchPage(fields.pages.qr));
      });
    },
    graph(values, summary = 'Sem ensaio') {
      return enqueue(async () => {
        // Valida o texto antes de enviar a curva; resumo e curva são publicados na mesma operação.
        const summaryFrame = writeMultilineText(fields.graphSummary, summary);
        await connection.send(clearCurve(fields.graph.channel));
        for (let index = 0; index < values.length; index += 126) {
          if (index && connection.info.mode !== 'demo') await delay(20);
          await connection.send(writeCurve(fields.graph.channel, values.slice(index, index + 126)));
        }
        await connection.send(summaryFrame);
        await connection.send(switchPage(fields.pages.graph));
      });
    },
    publish(state) {
      const text = state.measurementText;
      return send([
        [fields.resistance, text.resistance],
        [fields.resistanceBar, state.measurements.resistancePercent],
        [fields.testVoltage, text.testVoltage],
        [fields.remainingTime, text.remainingTime],
        [fields.current, text.current],
        ...['dar','pi','dd','cap'].map(name => [fields[name], state.resultText[name]]),
        [fields.status, state.status], [fields.clock, state.clock],
      ]);
    },
    input(name, text) { return send([[fields[name], text]]); },
    mode(state) { return send([[fields.modeSelected, state.mode.value]]); },
    selections(state) {
      const visible = state.selections.darPi || state.selections.dd;
      return send([[fields.darPiSelected, Number(state.selections.darPi)],
        [fields.ddSelected, Number(state.selections.dd)],
        ...fields.resultComponents.map(component => [
          { vp: component.sp, type: 'word' }, visible ? component.vp : 0xff00,
        ])]);
    },
  };
}
module.exports = { createDisplay };
