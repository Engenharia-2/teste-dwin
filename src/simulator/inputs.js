const definitions = {
  voltage: { label: 'Tensão', unit: 'V' },
  duration: { label: 'Tempo', unit: 's' },
  temperature: { label: 'Temperatura', unit: 'C' },
};

function validateInput(name, raw) {
  if (!definitions[name]) throw new Error('Campo desconhecido');
  if (raw.length > 10) throw new Error('Digite no máximo 10 caracteres');
  const text = raw.trim();
  if (!/^[+-]?\d+(?:[.,]\d+)?$/.test(text)) throw new Error('Digite apenas um número, com ponto ou vírgula decimal');
  const value = Number(text.replace(',', '.'));
  if (!Number.isFinite(value)) throw new Error('Número inválido');
  if (name === 'voltage' && (!Number.isInteger(value) || value < 500 || value > 10000)) throw new Error('Tensão deve ser inteira, de 500 a 10000 V');
  if (name === 'duration' && (!Number.isInteger(value) || value < 5 || value > 600)) throw new Error('Tempo deve ser inteiro, de 5 a 600 s; acima de 10 s exige DAR/PI');
  if (name === 'temperature' && (text.split(/[.,]/)[1] || '').length > 2) throw new Error('Temperatura aceita no máximo duas casas decimais');
  const formatted = new Intl.NumberFormat('pt-BR', { useGrouping: false, maximumFractionDigits: 2 }).format(value === 0 ? 0 : value);
  return { value, text: `${formatted} ${definitions[name].unit}` };
}
module.exports = { definitions, validateInput };
