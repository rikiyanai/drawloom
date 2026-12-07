import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nativeSpaces } from '../src/lib/portrait/compile';
import { checkedSettings, DEFAULT_PORTRAIT } from '../src/lib/portrait/types';

test('portable native padding never introduces bad half spaces', () => {
  for (let distance = 0; distance <= 2048; distance++) {
    const text = nativeSpaces(distance);
    assert.doesNotMatch(text, /^ | {2}|[^　 ]/u);
    const pixels = [...text].reduce((n,c) => n + (c === '　' ? 11 : 5), 0);
    assert.ok(Math.abs(pixels-distance) <= 5, `Unusable native gap at ${distance}`);
  }
});
test('project settings reject unbounded and nonfinite input', () => {
  assert.deepEqual(checkedSettings(DEFAULT_PORTRAIT), DEFAULT_PORTRAIT);
  for (const patch of [{rows:27},{rows:91},{rows:35.5},{tone:NaN},{detail:Infinity},{hair:-.1},{exposure:1.01}]) {
    assert.throws(() => checkedSettings({...DEFAULT_PORTRAIT,...patch}));
  }
});
