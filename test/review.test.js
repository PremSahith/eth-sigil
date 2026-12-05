import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkLabel, pingEndpoint, review } from '../src/review.js';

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
