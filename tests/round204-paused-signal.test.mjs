import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const start = html.indexOf('function autoProcess(s){');
const end = html.indexOf('window.ingestNileshSnapshot=autoProcess;', start);
assert.ok(start >= 0 && end > start, 'paper engine processor is present');
const processor = html.slice(start, end);

test('paused paper engine still evaluates fresh snapshots and displays the signal', () => {
  const evaluateAt = processor.indexOf('const base=evaluateDecision(');
  const pausedAt = processor.indexOf('if(!autoEnabled)');
  assert.ok(evaluateAt >= 0 && pausedAt > evaluateAt, 'signal evaluation must happen before paused-mode return');
  assert.match(processor.slice(pausedAt, pausedAt + 650), /Signal only:/);
  assert.match(processor.slice(pausedAt, pausedAt + 650), /no proposal or entry was created/);
});

test('paused mode cannot create or hand off a paper proposal', () => {
  const pausedAt = processor.indexOf('if(!autoEnabled)');
  const proposalAt = processor.indexOf('const proposal=buildTradeProposal', pausedAt);
  assert.ok(proposalAt > pausedAt);
  const pausedBranch = processor.slice(pausedAt, proposalAt);
  assert.match(pausedBranch, /pendingAutoApproval=null/);
  assert.match(pausedBranch, /qtApprovalCard/);
  assert.match(pausedBranch, /return \{accepted:true/);
});
