const { randomBytes } = require('node:crypto');
const { encodePoints, paginate } = require('./qr-codec');

function selectQrPoints(history) {
  // Preserva o último registro quando uma transição gera dois registros no mesmo instante.
  const rows = [];
  for (const row of history) {
    if (![row.seconds, row.currentUA, row.voltageV].every(Number.isFinite)) {
      throw new Error('Histórico contém ponto inválido para QR Code');
    }
    if (rows.length && row.seconds < rows.at(-1).seconds) throw new Error('Histórico fora de ordem');
    if (rows.at(-1)?.seconds === row.seconds) rows[rows.length - 1] = row;
    else rows.push(row);
  }
  if (!rows.length) return [];
  const selected = [rows[0]], start = rows[0].seconds;
  let next = start + 1;
  for (const row of rows.slice(1)) {
    if (row.seconds >= next - 1e-7) {
      selected.push(row);
      next = start + Math.floor(row.seconds - start + 1e-7) + 1;
    }
  }
  if (selected.at(-1) !== rows.at(-1)) selected.push(rows.at(-1));
  return selected.map(row => ({ seconds: row.seconds, currentUA: row.currentUA, voltageV: row.voltageV }));
}

function createQrCapture(history, id = randomBytes(8).toString('hex')) {
  const points = selectQrPoints(history);
  const metadata = { format: 'MG2', id, pointCount: points.length, sourceCount: history.length };
  if (!points.length) return { ...metadata, pages: [], rawBytes: 0, compressedBytes: 0, base64Bytes: 0 };
  const encoded = encodePoints(points);
  return { ...metadata, pages: paginate(encoded, id), rawBytes: encoded.raw.length,
    compressedBytes: encoded.compressed.length, base64Bytes: encoded.text.length };
}
module.exports = { selectQrPoints, createQrCapture };
