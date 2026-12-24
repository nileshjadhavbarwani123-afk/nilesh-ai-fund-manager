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

test('dashboard root serves the actual Round 198 HTML and required static assets', async t => {
  const port = await freePort();
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr += chunk; });
  t.after(() => { if (!child.killed) child.kill('SIGTERM'); });

  const base = `http://127.0.0.1:${port}`;
  let response;
  for (let attempt = 0; attempt < 50; attempt++) {
    if (child.exitCode !== null) throw new Error(`server exited early: ${stderr}`);
    try {
      response = await fetch(base);
      if (response.ok) break;
    } catch {}
    await delay(100);
  }

  assert.ok(response, `dashboard did not respond: ${stderr}`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /text\/html/);
  const html = await response.text();
  assert.match(html, /NILESH AI Fund Manager · NIFTY Mobile Paper Build · Round 198/);
  assert.match(html, /id="simpleDecisionPanel"/);
  assert.match(html, /id="simpleDecision"/);
  assert.match(html, /id="simpleDecisionReason"/);
  assert.match(html, /id="simpleTarget"/);
  assert.match(html, /id="simpleStopLoss"/);
  assert.match(html, /id="simplePnl"/);
  assert.match(html, /id="simpleBalance"/);
  assert.match(html, /BACKUP DUE · Not confirmed/);
  assert.match(html, /ageDays>=7/);
  assert.match(html, /newTrades>=5/);
  assert.match(html, /backupConfirmedTradeCount/);
  assert.match(html, /id="simpleBalance" title="Device journal is the primary record; server balance is temporary only\."\>LOCAL · ₹10,000\.00/);
  assert.match(html, /Round 209: read-only backend paper account summary/);
  assert.match(html, /PAPER_ACCOUNT_NOT_VERIFIED/);
  assert.match(html, /storage!=='EPHEMERAL_SERVER_MIRROR'/);
  assert.match(html, /TEMP · /);
  assert.match(html, /VIRTUAL BALANCE · TEMP SYNC/);
  assert.match(html, /Keep the requested simple dashboard synchronized with the paper engine/);
  assert.match(html, /NILESH AI · APP DIAGNOSTIC/);
  assert.match(html, /id="qtOpenTarget"/);
  assert.match(html, /id="qtOpenStop"/);
  assert.match(html, /id="qtOpenPnl"/);

  for (const asset of ['/manifest.webmanifest', '/icon-192.svg']) {
    const assetResponse = await fetch(base + asset);
    assert.equal(assetResponse.status, 200, `missing static asset: ${asset}`);
  }
});
