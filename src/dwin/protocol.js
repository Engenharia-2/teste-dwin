function writeBytes(vp, data) {
  if (!Number.isInteger(vp) || vp < 0 || vp > 0xffff ||
      !Buffer.isBuffer(data) || !data.length || data.length % 2 ||
      data.length > 252 || vp + data.length / 2 > 0x10000) {
    throw new RangeError('Endereço ou tamanho DGUS inválido');
  }
  const frame = Buffer.alloc(6 + data.length);
  frame.set([0x5a, 0xa5, 3 + data.length, 0x82]);
  frame.writeUInt16BE(vp, 4);
  data.copy(frame, 6);
  return frame;
}

function writeVP(vp, value) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) throw new RangeError('WORD inválida');
  const data = Buffer.alloc(2);
  data.writeUInt16BE(value);
  return writeBytes(vp, data);
}

function switchPage(page) {
  if (!Number.isInteger(page) || page < 0 || page > 0xffff) throw new RangeError('Página inválida');
  const data = Buffer.alloc(4);
  data.writeUInt16BE(0x5a01);
  data.writeUInt16BE(page, 2);
  return writeBytes(0x0084, data);
}

function clearCurve(channel) {
  validateChannel(channel);
  return writeVP(0x0301 + channel * 2, 0);
}

function validateChannel(channel) {
  if (!Number.isInteger(channel) || channel < 0 || channel > 7) throw new RangeError('Canal inválido');
}

// Comando 0x84: máscara de canais seguida por WORDs, não uma escrita de VP.
function writeCurve(channel, values) {
  validateChannel(channel);
  if (!Array.isArray(values) || !values.length || values.length > 126 ||
      values.some(value => !Number.isInteger(value) || value < 0 || value > 0xffff)) {
    throw new RangeError('Amostras de curva inválidas');
  }
  const frame = Buffer.alloc(5 + values.length * 2);
  frame.set([0x5a, 0xa5, 2 + values.length * 2, 0x84, 1 << channel]);
  values.forEach((value, index) => frame.writeUInt16BE(value, 5 + index * 2));
  return frame;
}

function writeText(field, text) {
  if (typeof text !== 'string' || !/^[\x20-\x7e]*$/.test(text)) {
    throw new TypeError('Texto não suportado: usar ASCII imprimível');
  }
  return encodeText(field, text);
}

function writeMultilineText(field, text) {
  if (typeof text !== 'string' || !/^(?:[\x20-\x7e]|\r\n)*$/.test(text)) {
    throw new TypeError('Resumo deve conter ASCII imprimível e quebras CRLF');
  }
  return encodeText(field, text);
}

function encodeText({ vp, bytes }, text) {
  // ASCII é compatível com o Encoding GBK configurado no display.
  const encoded = Buffer.from(text, 'ascii');
  if (!Number.isInteger(bytes) || bytes < 2 || bytes > 252 || bytes % 2 || encoded.length > bytes - 2) {
    throw new RangeError('Texto excede a área reservada, incluindo terminador');
  }
  const data = Buffer.alloc(bytes, 0xff);
  encoded.copy(data);
  return writeBytes(vp, data);
}

// QR aceita até458 bytes; uma escrita82 aceita252. Mantém o início inválido
// até que toda a cauda esteja pronta, evitando publicar um payload parcial.
function writeQrText({ vp, bytes }, text) {
  if (!Number.isInteger(bytes) || bytes < 2 || bytes % 2 || bytes > 460 ||
      typeof text !== 'string' || !/^[\x20-\x7e]*$/.test(text) || text.length > bytes - 2) {
    throw new RangeError('Texto ou reserva QR inválidos');
  }
  const data = Buffer.alloc(bytes, 0xff);
  // Alinha o terminador WORD; importadores devem ignorar espaço final.
  data.write(text.length % 2 ? text + ' ' : text, 0, 'ascii');
  const frames = [writeVP(vp, 0xffff)];
  for (let offset = 252; offset < bytes; offset += 252) {
    frames.push(writeBytes(vp + offset / 2, data.subarray(offset, offset + 252)));
  }
  frames.push(writeBytes(vp, data.subarray(0, Math.min(252, bytes))));
  return frames;
}

// Preserva a recepção fragmentada, inclusive cabeçalho dividido entre eventos.
function createParser(onFrame) {
  let buffer = Buffer.alloc(0);
  return function receive(chunk) {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 3) {
      const start = buffer.indexOf(Buffer.from([0x5a, 0xa5]));
      if (start < 0) {
        buffer = buffer.at(-1) === 0x5a ? Buffer.from([0x5a]) : Buffer.alloc(0);
        return;
      }
      buffer = buffer.subarray(start);
      if (buffer.length < 3) return;
      if (buffer[2] < 3) { buffer = buffer.subarray(1); continue; }
      const size = 3 + buffer[2];
      if (buffer.length < size) return;
      const frame = Buffer.from(buffer.subarray(0, size));
      buffer = buffer.subarray(size);
      onFrame(frame);
    }
  };
}

function parseFrame(frame) {
  if (!Buffer.isBuffer(frame) || frame.length < 6 || frame[0] !== 0x5a ||
      frame[1] !== 0xa5 || frame.length !== frame[2] + 3) throw new Error('Frame DGUS inválido');
  if (frame[3] !== 0x83) return null;
  if (frame.length < 7 || frame[6] === 0 || frame.length !== 7 + 2 * frame[6]) {
    throw new Error('Quantidade de WORDs incompatível com frame 0x83');
  }
  return { vp: frame.readUInt16BE(4), data: frame.subarray(7) };
}

function decodeInputText(data) {
  const end = data.findIndex(byte => byte === 0xff || byte === 0);
  const text = end < 0 ? data : data.subarray(0, end);
  if (text.some(byte => byte < 0x20 || byte > 0x7e)) throw new Error('Entrada não contém texto ASCII válido');
  return text.toString('ascii');
}

module.exports = { writeBytes, writeVP, writeText, writeMultilineText, writeQrText, switchPage, clearCurve, writeCurve,
  createParser, parseFrame, decodeInputText };
