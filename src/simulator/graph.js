// Projeção do histórico para uma curva de largura fixa, sem alterar as leituras originais.
function resistanceCurve(history, { width, maxResistance }) {
  if (!history.length) return [];
  const value = row => Number.isFinite(row.resistanceMOhm)
    ? Math.round(Math.max(0, Math.min(maxResistance, row.resistanceMOhm))) : 0;
  const start = history[0].seconds, end = history.at(-1).seconds;
  if (end <= start) return Array(width).fill(value(history.at(-1)));
  if (history.length <= width) {
    let index = 0;
    return Array.from({ length: width }, (_, pixel) => {
      const time = start + (end - start) * pixel / (width - 1);
      while (index + 1 < history.length && history[index + 1].seconds <= time) index++;
      const left = history[index], right = history[index + 1];
      if (!right || right.seconds <= left.seconds) return value(left);
      const ratio = (time - left.seconds) / (right.seconds - left.seconds);
      return Math.round(value(left) + (value(right) - value(left)) * ratio);
    });
  }
  // Dois extremos por intervalo de tempo preservam picos e quedas estreitas.
  const buckets = Array.from({ length: width / 2 }, () => []);
  for (const row of history) {
    const index = Math.min(buckets.length - 1,
      Math.floor((row.seconds - start) / (end - start) * buckets.length));
    buckets[index].push(value(row));
  }
  let previous = value(history[0]);
  return buckets.flatMap(bucket => {
    if (!bucket.length) return [previous, previous];
    const min = Math.min(...bucket), max = Math.max(...bucket);
    const pair = bucket.indexOf(min) <= bucket.indexOf(max) ? [min, max] : [max, min];
    previous = bucket.at(-1);
    return pair;
  });
}
module.exports = { resistanceCurve };
