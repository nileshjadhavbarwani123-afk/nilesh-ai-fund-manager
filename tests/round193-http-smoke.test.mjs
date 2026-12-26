import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', error => error ? reject(error) : resolve()));
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('HTTP smoke test: health is healthy and Groww/order access fails closed', async t => {
  const port = await freePort();
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), APP_ORIGIN: 'https://configured-but-different.example', GROWW_ACCESS_TOKEN: '', GROWW_LIVE_DATA_ENTITLED: 'false' },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr += chunk; });
  t.after(() => { if (!child.killed) child.kill('SIGTERM'); });

  const base = `http://127.0.0.1:${port}`;
  let health;
  for (let attempt = 0; attempt < 50; attempt++) {
    if (child.exitCode !== null) throw new Error(`server exited early: ${stderr}`);
    try {
      const response = await fetch(`${base}/health`);
      if (response.ok) { health = await response.json(); break; }
    } catch {}
    await delay(100);
  }
  assert.ok(health, `server did not become ready: ${stderr}`);
  assert.equal(health.status, 'ok');
  assert.equal(health.release, 'Round 217');
  assert.equal(health.liveOrders, 'DISABLED');

  const statusResponse = await fetch(`${base}/api/groww/status`);
  assert.equal(statusResponse.status, 200);
  const status = await statusResponse.json();
  assert.equal(status.status, 'WAIT');
  assert.equal(status.configured, false);
  assert.equal(status.liveDataEntitled, false);
  assert.equal(status.orderRouting, 'DISABLED');

  const quoteResponse = await fetch(`${base}/api/groww/quote`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ exchangeSymbol: 'NSE_NIFTY2612525000CE' })
  });
  assert.equal(quoteResponse.status, 403);
  assert.equal((await quoteResponse.json()).error, 'LIVE_DATA_SUBSCRIPTION_REQUIRED');

  const orderResponse = await fetch(`${base}/api/orders`, { method: 'POST' });
  assert.equal(orderResponse.status, 405);

  const sameOrigin = await fetch(`${base}/api/groww/status`, {
    headers: { origin: base, 'x-forwarded-proto': 'http' }
  });
  assert.equal(sameOrigin.status, 200, 'same-origin dashboard request should work even when APP_ORIGIN contains a different additional origin');

  const blockedOrigin = await fetch(`${base}/api/groww/status`, {
    headers: { origin: 'https://untrusted.example' }
  });
  assert.equal(blockedOrigin.status, 403);
});
