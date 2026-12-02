'use strict';

function normalizePositiveInteger(value, fallback, label) {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number) || !Number.isInteger(number) || number <= 0) {
    throw new Error(`${label} 须为正整数——自纠：传 1、2、50 等正整数`);
  }
  return number;
}

module.exports = { normalizePositiveInteger };
