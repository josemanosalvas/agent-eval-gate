import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apart, changeText, fixed, halfWidthText, intervalText } from '../src/format.ts';

test('changes, intervals and half-widths share the unit of their measure', () => {
  assert.equal(changeText('resolved', -0.175), '−17.5 pts');
  assert.equal(changeText('cost', 0.112), '+11.2%');
  assert.equal(changeText('quality', 0.25), '+0.250');
  assert.equal(changeText('resolved', 0.05, { sign: false }), '5.0 pts');
  assert.equal(intervalText('resolved', [-0.275, -0.083]), '[−27.5, −8.3]');
  assert.equal(intervalText('quality', null), '—');
  assert.equal(halfWidthText('resolved', 0.121), '±12.1 pts');
  assert.equal(halfWidthText('tests_broken', 0.5), '±0.500');
});

test('very large values print with an exponent', () => {
  assert.equal(fixed(1e300, 3), '1.000e+300');
  assert.equal(fixed(-2.5e12, 1), '−2.500e+12');
  assert.equal(changeText('quality', 1e300), '+1.000e+300');
  assert.equal(fixed(123456.789, 3), '123456.789');
});

test('apart adds decimals until two values print differently', () => {
  assert.deepEqual(apart('quality', -0.00002, 0), ['−0.00002', '0.00000']);
  assert.deepEqual(apart('resolved', 0.0499, 0.05, { sign: false }), ['4.99 pts', '5.00 pts']);
  assert.deepEqual(apart('resolved', 0.031, 0.05, { sign: false }), ['3.1 pts', '5.0 pts']);
});
