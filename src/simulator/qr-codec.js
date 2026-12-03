const { deflateRawSync, inflateRawSync } = require('node:zlib');
const { createHash } = require('node:crypto');

const MAX_POINTS = 100000;
const MAX_PARTS = 4096;
const checksum = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 8);

function putInteger(bytes, value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Inteiro QR fora da faixa segura');
  while (value >= 128) {
    bytes.push(value % 128 + 128);
    value = Math.floor(value / 128);
  }
  bytes.push(value);
}

function encodePoints(points) {
  if (!points.length || points.length > MAX_POINTS) throw new Error('Quantidade de pontos QR inválida');
  const bytes = [];
  putInteger(bytes, points.length);
  const previous = [0, 0, 0];
  for (const point of points) {
    [point.seconds, point.currentUA, point.voltageV].forEach((value, column) => {
      if (!Number.isFinite(value)) throw new Error('Valor QR inválido');
      // Mesma quantização de duas casas do MG1, inclusive valores negativos.
      const scaled = Math.round(Number(value.toFixed(2)) * 100);
      const delta = scaled - previous[column];
      if (!Number.isSafeInteger(scaled) || (column === 0 && delta < 0)) throw new Error('Valor QR fora da faixa/ordem');
      putInteger(bytes, delta >= 0 ? 2 * delta : -2 * delta - 1);
      previous[column] = scaled;
    });
  }
  const raw = Buffer.from(bytes);
  const compressed = deflateRawSync(raw, { level: 9 });
  return { raw, compressed, hash: checksum(compressed), text: compressed.toString('base64') };
}

function decodePoints(compressed) {
  const bytes = inflateRawSync(compressed, { maxOutputLength: 8 * 1024 * 1024 });
  let offset = 0;
  function getInteger() {
    let value = 0, factor = 1, length = 0;
    while (offset < bytes.length && length < 8) {
      const byte = bytes[offset++]; length++;
      value += (byte % 128) * factor;
      if (!Number.isSafeInteger(value)) throw new Error('Inteiro QR excede faixa segura');
      if (byte < 128) {
        if (length > 1 && byte === 0) throw new Error('Inteiro QR não canônico');
        return value;
      }
      factor *= 128;
    }
    throw new Error('Inteiro QR incompleto/inválido');
  }
  const count = getInteger();
  if (!count || count > MAX_POINTS) throw new Error('Quantidade de pontos QR inválida');
  const previous = [0, 0, 0], points = [];
  for (let index = 0; index < count; index++) {
    for (let column = 0; column < 3; column++) {
      const zigzag = getInteger();
      const delta = zigzag % 2 ? -(zigzag + 1) / 2 : zigzag / 2;
      if (column === 0 && delta < 0) throw new Error('Tempo QR fora de ordem');
      previous[column] += delta;
      if (!Number.isSafeInteger(previous[column])) throw new Error('Valor QR excede faixa segura');
    }
    points.push({ seconds: previous[0] / 100, currentUA: previous[1] / 100, voltageV: previous[2] / 100 });
  }
  if (offset !== bytes.length) throw new Error('Dados QR excedentes');
  return points;
}

function paginate(encoded, id) {
  if (!/^[a-f0-9]{16}$/.test(id)) throw new Error('Identificador QR deve conter16 dígitos hexadecimais');
  const header = (part, total) => `MG2|${id}|${part}/${total}|${encoded.hash}|`;
  let total = 1;
  while (true) {
    const pages = [];
    let offset = 0;
    while (offset < encoded.text.length) {
      const prefix = header(pages.length + 1, total);
      const size = 450 - prefix.length;
      const text = prefix + encoded.text.slice(offset, offset + size);
      pages.push(text.length % 2 ? text + ' ' : text);
      offset += size;
    }
    if (pages.length > MAX_PARTS) throw new Error('Quantidade de partes QR excedida');
    if (pages.length === total) return pages;
    total = pages.length;
  }
}

function decodeQrParts(parts) {
  if (!Array.isArray(parts) || !parts.length || parts.length > MAX_PARTS) throw new Error('Lista de partes QR inválida');
  const chunks = new Map();
  let capture = null;
  for (const part of parts) {
    if (typeof part !== 'string' || part.length > 450) throw new Error('Tamanho de parte QR inválido');
    const match = /^MG2\|([a-f0-9]{16})\|([1-9][0-9]*)\/([1-9][0-9]*)\|([a-f0-9]{8})\|([A-Za-z0-9+/=]+)$/.exec(part.trim());
    if (!match) throw new Error('Formato QR inválido; esperado MG2');
    const [, id, indexText, totalText, hash, chunk] = match;
    const index = Number(indexText), total = Number(totalText);
    if (total > MAX_PARTS || index > total) throw new Error('Índice de parte QR inválido');
    if (capture && (id !== capture.id || total !== capture.total || hash !== capture.hash)) throw new Error('Partes de capturas QR diferentes');
    capture = { id, total, hash };
    if (chunks.has(index) && chunks.get(index) !== chunk) throw new Error('Parte QR duplicada com conteúdo diferente');
    chunks.set(index, chunk);
  }
  if (chunks.size !== capture.total) throw new Error(`Partes QR incompletas: ${chunks.size}/${capture.total}`);
  const text = Array.from({ length: capture.total }, (_, index) => chunks.get(index + 1)).join('');
  const compressed = Buffer.from(text, 'base64');
  if (compressed.toString('base64') !== text) throw new Error('Base64 QR inválido');
  if (checksum(compressed) !== capture.hash) throw new Error('Integridade QR inválida');
  return { format: 'MG2', id: capture.id, units: { seconds: 's', currentUA: 'uA', voltageV: 'V' },
    points: decodePoints(compressed) };
}

module.exports = { encodePoints, decodeQrParts, paginate };
