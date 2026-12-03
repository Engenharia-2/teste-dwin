const fields = require('../dwin/vp-map');
const { parseFrame, decodeInputText } = require('../dwin/protocol');
const { resistanceCurve } = require('../simulator/graph');
const { createQrCapture } = require('../simulator/qr');
const { formatGraphSummary } = require('../simulator/summary');

function createInputReceiver(simulator, display) {
  const info = { lastInput: null, lastButton: null, lastMode: null, lastNavigation: null, qr: null, error: null };
  const names = ['voltage', 'duration', 'temperature'];
  let pending = Promise.resolve();
  let qrCapture = null, qrIndex = -1;
  return {
    info,
    receive(frame) {
      pending = pending.then(async () => {
        try {
          const message = parseFrame(frame);
          if (!message) return;
          if (message.vp === fields.qrPressed.vp || message.vp === fields.qrAction.vp) {
            if (message.data.length !== 2) throw new Error('Evento QR deve conter uma WORD');
            const key = message.data.readUInt16BE(0);
            const open = message.vp === fields.qrPressed.vp;
            const action = open ? (key === fields.qrPressed.key ? 'open' : null) : fields.qrAction.keys[key];
            if (!action) throw new Error('Key Value QR desconhecido');
            if (action === 'back') {
              const sent = await display.page(fields.pages.main);
              info.lastNavigation = { vp: message.vp, page: fields.pages.main,
                receivedAt: new Date().toISOString(), returned: sent };
              info.error = sent ? null : 'Falhou o retorno da página QR';
              return;
            }
            if (open) { qrCapture = createQrCapture(simulator.history()); qrIndex = -1; }
            if (!qrCapture) throw new Error('Abra o QR Code antes de usar as setas');
            const total = qrCapture.pages.length;
            const index = open || qrIndex < 0 ? 0 : Math.max(0, Math.min(total - 1,
              qrIndex + (action === 'next' ? 1 : -1)));
            const position = total ? `Parte ${index + 1} de ${total}` : 'Sem ensaio';
            const payload = qrCapture.pages[index] || '';
            info.qr = { id: qrCapture.id, part: total ? index + 1 : 0, total,
              format: qrCapture.format, rawBytes: qrCapture.rawBytes, compressedBytes: qrCapture.compressedBytes,
              base64Bytes: qrCapture.base64Bytes,
              pointCount: qrCapture.pointCount, sourceCount: qrCapture.sourceCount,
              payload, bytes: payload.length, position, returned: false, receivedAt: new Date().toISOString() };
            const sent = await display.qr(payload, position, open);
            if (sent) qrIndex = index;
            info.qr.returned = sent;
            info.lastNavigation = { vp: message.vp, page: fields.pages.qr,
              receivedAt: info.qr.receivedAt, returned: sent };
            info.error = sent ? null : 'Evento QR recebido, mas falhou o envio à DWIN';
            return;
          }
          if (message.vp === fields.graphPressed.vp || message.vp === fields.graphBackPressed.vp) {
            const graph = message.vp === fields.graphPressed.vp;
            const event = graph ? fields.graphPressed : fields.graphBackPressed;
            if (message.data.length !== 2 || message.data.readUInt16BE(0) !== event.key) {
              throw new Error('Evento de navegação inválido');
            }
            const capture = graph ? simulator.captureGraph() : null;
            const history = capture ? capture.history : [];
            const summary = capture ? formatGraphSummary(capture) : null;
            const values = graph ? resistanceCurve(history, fields.graph) : [];
            info.lastNavigation = { vp: message.vp, page: graph ? fields.pages.graph : fields.pages.main,
              receivedAt: new Date().toISOString(), samples: history.length, points: values.length,
              startSeconds: history[0]?.seconds ?? null, endSeconds: history.at(-1)?.seconds ?? null,
              summary, returned: false };
            const sent = graph ? await display.graph(values, summary) : await display.page(fields.pages.main);
            info.lastNavigation.returned = sent;
            info.error = sent ? null : 'Evento recebido, mas falhou o envio do gráfico/navegação à DWIN';
            return;
          }
          if (message.vp === fields.savePressed.vp) {
            if (message.data.length !== 2 || message.data.readUInt16BE(0) !== fields.savePressed.key) throw new Error('Evento Salvar inválido');
            simulator.save(); info.error = null; return;
          }
          if (message.vp === fields.modePressed.vp) {
            if (message.data.length !== 2) throw new Error('Evento de modo deve conter uma WORD');
            const key = message.data.readUInt16BE(0);
            const name = fields.modePressed.keys[key];
            if (!name) throw new Error(`Key Value de modo desconhecido: ${key}`);
            try { simulator.selectMode(name); }
            catch (error) { await display.mode(simulator.snapshot()); throw error; }
            info.lastMode = { name, key, vp: message.vp, receivedAt: new Date().toISOString(), returned: false };
            const sent = await display.mode(simulator.snapshot());
            info.lastMode.returned = sent;
            info.error = sent ? null : 'Modo recebido, mas falhou o envio da seleção à DWIN';
            return;
          }
          if (message.vp === fields.selectionPressed.vp) {
            if (message.data.length !== 2) throw new Error('Evento de botão deve conter uma WORD');
            const key = message.data.readUInt16BE(0);
            const name = fields.selectionPressed.keys[key];
            if (!name) throw new Error(`Key Value de botão desconhecido: ${key}`);
            simulator.toggleSelection(name);
            info.lastButton = { name, key, vp: message.vp, receivedAt: new Date().toISOString(),
              selected: simulator.snapshot().selections[name], returned: false };
            const sent = await display.selections(simulator.snapshot());
            info.lastButton.returned = sent;
            info.error = sent ? null : 'Toque recebido, mas falhou o envio dos círculos à DWIN';
            return;
          }
          const name = names.find(name => fields[name].vp === message.vp);
          if (!name) return;
          let raw = '';
          let decodingError = null;
          try { raw = decodeInputText(message.data); }
          catch (error) { decodingError = error.message; }
          let input;
          try { input = simulator.receiveInput(name, raw, decodingError); }
          catch (error) {
            const original = simulator.snapshot().inputs[name];
            if (original.text) await display.input(name, original.text);
            throw error;
          }
          info.lastInput = { name, vp: message.vp, raw, receivedAt: input.receivedAt, returned: false };
          info.error = input.error;
          if (!input.error) {
            const sent = await display.input(name, input.text);
            info.lastInput.returned = sent;
            if (!sent) info.error = 'Valor recebido, mas falhou o envio da unidade à DWIN';
          }
        } catch (error) { info.error = error.message; }
      });
      return pending;
    },
  };
}
module.exports = { createInputReceiver };
