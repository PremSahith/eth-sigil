import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkLabel, pingEndpoint, review, proofFor } from '../src/review.js';

// Fake web: maps URL -> { status, text }. Anything else is a live 200 page.
const fakeWeb = (files) => async (url) => files[url] ?? (url.endsWith('/.well-known/namesmith.txt') ? { ok: false, alive: true, status: 404, text: '' } : { ok: true, alive: true, status: 200, text: '<html>' });
const req = { label: 'stormwatch', description: 'Sends storm alerts for any city.', endpoints: { web: 'https://storm.example/app' } };

test('ownership: no proof file -> refused, with instructions', async () => {
  const r = await review(req, fakeWeb({}));
  assert.equal(r.allow, false);
  assert.match(r.reason, /not found/);
  assert.equal(r.proofs[0].file, 'https://storm.example/.well-known/namesmith.txt');
  assert.match(r.proofs[0].token, /^namesmith-verify=[0-9a-f]{32}$/);
});

test('ownership: correct token -> allowed', async () => {
  const { file, token } = proofFor('stormwatch', 'https://storm.example/app');
  const r = await review(req, fakeWeb({ [file]: { ok: true, alive: true, status: 200, text: `other-line\n${token}\n` } }));
  assert.equal(r.allow, true);
  assert.equal(r.proofs[0].proven, true);
});

test('ownership: token for another name or site does not work', async () => {
  const { file } = proofFor('stormwatch', 'https://storm.example');
  const wrong = [proofFor('otherbot', 'https://storm.example').token, proofFor('stormwatch', 'https://evil.example').token].join('\n');
  const r = await review(req, fakeWeb({ [file]: { ok: true, alive: true, status: 200, text: wrong } }));
  assert.equal(r.allow, false);
  assert.match(r.reason, /does not contain/);
});

test('label rules', () => {
  assert.equal(checkLabel('weatherbot'), null);
  assert.equal(checkLabel('my-bot-2'), null);
  assert.match(checkLabel('ab'), /3-32/);
  assert.match(checkLabel('-bad'), /3-32/);
  assert.match(checkLabel('Bad'), /3-32/);
  assert.match(checkLabel('uniswap-official'), /reserved/);
  assert.match(checkLabel('vitalikbot'), /reserved/);
});

test('endpoint ping blocks unsafe targets', async () => {
  assert.match((await pingEndpoint('http://example.com')).reason, /https/);
  assert.match((await pingEndpoint('https://127.0.0.1')).reason, /private/);
  assert.match((await pingEndpoint('https://localhost')).reason, /private/);
  assert.match((await pingEndpoint('not a url')).reason, /invalid/);
});

test('review refuses bad input before any network call', async () => {
  assert.equal((await review({ label: 'okbot', description: 'short', endpoints: {} })).allow, false);
  assert.equal((await review({ label: 'okbot', description: 'long enough description', endpoints: { ftp: 'x' } })).allow, false);
});
