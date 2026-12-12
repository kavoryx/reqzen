'use strict';
// Machine-readable report (step S44). Keys are in a stable order so the same run gives the same text.
const order = (value) => {
  if (Array.isArray(value)) return value.map(order);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((k) => [k, order(value[k])]));
  return value;
};
module.exports = { render: (report) => JSON.stringify(order(report), null, 2) };
