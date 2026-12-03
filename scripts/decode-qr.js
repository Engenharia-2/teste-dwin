const { readFileSync } = require('node:fs');
const { decodeQrParts } = require('../src/simulator/qr-codec');

const file = process.argv[2];
if (!file || file === '--help') {
  console.log('Uso: npm run decode-qr -- arquivo.txt\nUma parte MG2 por linha; saída JSON no console. Use - para ler da entrada padrão.');
  if (!file) process.exitCode = 1;
} else {
  try {
    const parts = readFileSync(file === '-' ? 0 : file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim());
    console.log(JSON.stringify(decodeQrParts(parts), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
