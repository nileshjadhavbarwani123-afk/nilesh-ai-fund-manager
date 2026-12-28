import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('paper tracker labels user-entered dates as manual journal dates', () => {
  assert.match(html, /Journal dates logged \(manual\)/);
  assert.match(html, /Manual journal date/);
  assert.match(html, /not an exchange-verified session/i);
});

test('paper journal explicitly refuses to treat manual dates as verified NSE sessions', () => {
  assert.match(html, /not proof of 30 verified NSE sessions/i);
  assert.match(html, /NSE session verification is NOT established/i);
});

test('live orders remain disabled pending independent review and explicit approval', () => {
  assert.match(html, /Live orders remain disabled/);
  assert.match(html, /independent safety review and explicit approval are still required/i);
});
