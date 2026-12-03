const { loadEnvFile } = require('node:process');
const path = require('node:path');

// Resolve pela pasta do projeto, independentemente do diretório do terminal.
// Variáveis já definidas no ambiente têm prioridade sobre o arquivo.
try {
  loadEnvFile(path.join(__dirname, '../../.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
