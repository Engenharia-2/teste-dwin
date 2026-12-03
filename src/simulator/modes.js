const modes = Object.freeze({
  constant: Object.freeze({ name: 'constant', label: 'Constante', value: 1 }),
  ramp: Object.freeze({ name: 'ramp', label: 'Rampa', value: 2 }),
  steps: Object.freeze({ name: 'steps', label: 'Degraus', value: 3 }),
});
module.exports = { modes };
