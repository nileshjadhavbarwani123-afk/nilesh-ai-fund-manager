import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('all inline browser scripts parse as JavaScript', () => {
  const scripts = [...html.matchAll(/<script\\b[^>]*>([\\s\\S]*?)<\\/script>/gi)];
  assert.ok(scripts.length > 0, 'expected inline scripts');
  scripts.forEach((match, index) => {
    assert.doesNotThrow(() => new vm.Script(match[1], { filename: `index.html:inline-script-${index + 1}` }));
  });
});

test('simple dashboard exposes target, stop and paper P&L fields', () => {
  for (const id of ['qtSignal', 'qtOpenTarget', 'qtOpenStop', 'qtOpenPnl', 'qtStatus']) {
    assert.match(html, new RegExp(`id="${id}"`), `missing ${id}`);
  }
});

test('compact panel is fed by the AI_AUTO paper engine and fails closed on stale feed', () => {
  assert.match(html, /state\\.trades\\.find\\(t=>t\\.status==='OPEN'&&t\\.source==='AI_AUTO'\\)/);
  assert.match(html, /qSignal\\.textContent=fresh\\?lastAutoDecision:'WAIT'/);
  assert.match(html, /open&&fresh&&Number\\.isFinite\\(Number\\(open\\.ltp\\)\\)/);
  assert.match(html, /PaperRiskUI\\.settle\\(Number\\(open\\.entry\\),Number\\(open\\.ltp\\),Number\\(open\\.qty\\)\\)/);
  assert.match(html, /STALE · —/);
});

test('compact panel does not expose a broker order action', () => {
  const panel = html.match(/<section id="quickTrade"[\\s\\S]*?<\\/section>/)?.[0];
  assert.ok(panel, 'quickTrade section must exist');
  assert.match(panel, /REAL ORDERS OFF/);
  assert.match(panel, /Approve paper entry/);
  assert.match(panel, /No live broker order is sent/);
});
