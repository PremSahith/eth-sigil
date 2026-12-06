import 'dotenv/config';
import express from 'express';
import { createHash } from 'node:crypto';
import { paymentMiddleware } from '@x402/express';
import { x402ResourceServer, HTTPFacilitatorClient } from '@x402/core/server';
import { ExactHederaScheme as ServerScheme } from '@x402/hedera/exact/server';
import { ExactHederaScheme as ClientScheme } from '@x402/hedera/exact/client';
import { createClientHederaSigner, PrivateKey } from '@x402/hedera';
import { wrapFetchWithPayment, x402Client, decodePaymentResponseHeader } from '@x402/fetch';
import { review, proofFor } from './review.js';
import { record, readLedger, balanceTinybar } from './ledger.js';
import { writeRecords, isTaken, fullName, getText } from './ens.js';

const required = ['HEDERA_ACCOUNT_ID', 'HEDERA_PRIVATE_KEY', 'HEDERA_TOPIC_ID', 'SEPOLIA_RPC_URL', 'SEPOLIA_PRIVATE_KEY', 'ENS_PARENT_NAME'];
const missing = required.filter((k) => !process.env[k]);
if (missing.length) { console.error(`Missing env: ${missing.join(', ')} (see .env.example)`); process.exit(1); }

const NETWORK = 'hedera:testnet';
const BASE_PRICE = BigInt(process.env.PRICE_TINYBAR || 100_000_000); // 1 HBAR
const LOW_BALANCE = BigInt(process.env.LOW_BALANCE_TINYBAR || 2_000_000_000); // 20 HBAR

// Adaptive pricing: double the price when the treasury runs low. Balance is refreshed every 30s.
let balance = 0n;
const refresh = async () => { try { balance = BigInt(await balanceTinybar()); } catch (e) { console.warn('balance refresh failed', e.message); } };
await refresh(); setInterval(refresh, 30_000);
const currentPrice = () => (balance < LOW_BALANCE ? BASE_PRICE * 2n : BASE_PRICE);

// --- x402 seller side (Blocky402 facilitator) ---
const facilitator = new HTTPFacilitatorClient({ url: process.env.X402_FACILITATOR_URL || 'https://api.testnet.blocky402.com' });
const resourceServer = new x402ResourceServer(facilitator).register('hedera:*', new ServerScheme());
resourceServer.onAfterSettle(async ({ result, requirements }) => {
  await record({ kind: 'income', item: 'name-registration', amount: requirements.amount, unit: 'tinybar', tx: result.transaction, payer: result.payer })
    .catch((e) => console.error('ledger write failed', e.message));
});

// --- x402 buyer side: the agent pays for its own inputs from its own account ---
const buyer = new x402Client()
  .register('hedera:*', new ClientScheme(createClientHederaSigner(process.env.HEDERA_ACCOUNT_ID, PrivateKey.fromStringECDSA(process.env.HEDERA_PRIVATE_KEY), { network: NETWORK })))
  .setSpendControls({ allowedAssets: [{ network: NETWORK, asset: '0.0.0', maxAmountPerPayment: process.env.INPUT_MAX_TINYBAR || '10000000' }] });
let lastSpend = null;
buyer.onAfterPaymentCreation(async ({ selectedRequirements }) => { lastSpend = selectedRequirements.amount; });
const payingFetch = wrapFetchWithPayment(fetch, buyer);

async function buyInput(label) {
  if (!process.env.INPUT_X402_URL) return null;
  lastSpend = null;
  const res = await payingFetch(`${process.env.INPUT_X402_URL}?q=${encodeURIComponent(label)}`);
  const paid = res.headers.get('PAYMENT-RESPONSE');
  if (lastSpend && paid) {
    await record({ kind: 'cost', item: 'x402-input', amount: lastSpend, unit: 'tinybar', tx: decodePaymentResponseHeader(paid).transaction });
  }
  return res.ok ? (await res.text()).slice(0, 300) : null;
}

// --- app ---
const app = express();
app.get('/assets/motion.js', (_req, res) =>
  res.sendFile(new URL('../node_modules/framer-motion/dist/dom.js', import.meta.url).pathname));
app.get(['/register', '/name/:label', '/explore', '/ledger', '/docs', '/about', '/verify', '/pricing', '/ownership', '/faq'], (_req, res) =>
  res.sendFile(new URL('../public/index.html', import.meta.url).pathname));
app.use(express.json({ limit: '16kb' }));
app.use(express.static(new URL('../public', import.meta.url).pathname));

// Review happens BEFORE payment, so refused requests are never charged. Cached so the paid retry doesn't re-run it.
const reviews = new Map();
async function runReview(body) {
  const key = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  if (!reviews.has(key)) {
    const r = await review(body);
    if (r.allow && (await isTaken(body.label))) Object.assign(r, { allow: false, reason: `${fullName(body.label)} is already taken` });
    if (r.usage) record({ kind: 'cost', item: 'llm', amount: r.usage.input_tokens + r.usage.output_tokens, unit: 'tokens' }).catch(() => {});
    if (!r.allow) return r; // don't cache refusals: the customer may add their proof file and retry
    reviews.set(key, r);
    if (reviews.size > 500) reviews.delete(reviews.keys().next().value);
  }
  return reviews.get(key);
}

// Namesmith's own proof file, so it can register names for agents hosted on its own site (PUBLIC_URL).
app.get('/.well-known/namesmith.txt', (_req, res) => {
  const labels = (process.env.SELF_LABELS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!process.env.PUBLIC_URL || !labels.length) return res.status(404).send('not configured');
  res.type('text/plain').send(labels.map((l) => proofFor(l, process.env.PUBLIC_URL).token).join('\n') + '\n');
});

app.post('/check', async (req, res) => {
  try { const r = await runReview(req.body); res.json({ ...r, usage: undefined, price: { amount: currentPrice().toString(), asset: 'HBAR (tinybar)' } }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/register', async (req, res, next) => {
  try {
    const r = await runReview(req.body);
    if (!r.allow) return res.status(400).json({ allow: false, reason: r.reason });
    req.review = r; next();
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.use(paymentMiddleware({
  'POST /register': {
    accepts: { scheme: 'exact', network: NETWORK, payTo: process.env.HEDERA_ACCOUNT_ID, price: () => ({ amount: currentPrice().toString(), asset: '0.0.0' }) },
    description: 'Verified ENS identity for an AI agent: <label>.' + process.env.ENS_PARENT_NAME,
  },
}, resourceServer));

const REG_KEY = /^agent-registration\[0x[0-9a-fA-F]+\]\[[^\[\]]+\]$/;

app.post('/register', async (req, res) => {
  const { label, registration } = req.body;
  const r = req.review;
  try {
    await buyInput(label).catch((e) => console.warn('input purchase failed', e.message));
    const records = { 'agent-context': r.context, 'namesmith:verified': `ownership proven at ${new Date().toISOString()} via /.well-known/namesmith.txt` };
    for (const [p, url] of Object.entries(r.endpoints)) records[`agent-endpoint[${p}]`] = url;
    // ENSIP-25: customer supplies the key built from the ERC-7930 registry address and agent id.
    if (typeof registration === 'string' && REG_KEY.test(registration)) records[registration] = '1';
    const out = await writeRecords(label, records);
    await record({ kind: 'event', item: 'registered', name: out.name, ensTxs: out.txs }).catch(() => {});
    res.json({ name: out.name, records, ensTxs: out.txs });
  } catch (e) {
    console.error('register failed', e);
    res.status(500).json({ error: 'registration failed, you were not charged', detail: e.message }); // 5xx => payment is not settled
  }
});

// Public lookup: lets anyone (human or agent) verify a Namesmith-issued identity.
const LOOKUP_KEYS = ['agent-context', 'agent-endpoint[mcp]', 'agent-endpoint[a2a]', 'agent-endpoint[web]', 'namesmith:verified'];
app.get('/api/name/:label', async (req, res) => {
  const { label } = req.params;
  if (!/^[a-z0-9-]{1,63}$/.test(label)) return res.status(400).json({ error: 'invalid label' });
  try {
    const name = fullName(label);
    const values = await Promise.all(LOOKUP_KEYS.map((k) => getText(name, k)));
    const records = Object.fromEntries(LOOKUP_KEYS.map((k, i) => [k, values[i]]).filter(([, v]) => v));
    res.json({ name, exists: Object.keys(records).length > 0, records });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/stats', async (_req, res) => {
  try {
    const entries = await readLedger();
    const sum = (kind) => entries.filter((e) => e.kind === kind && e.unit === 'tinybar').reduce((a, e) => a + BigInt(e.amount), 0n);
    res.json({
      account: process.env.HEDERA_ACCOUNT_ID, topic: process.env.HEDERA_TOPIC_ID, parent: process.env.ENS_PARENT_NAME,
      balance: balance.toString(), price: currentPrice().toString(),
      income: sum('income').toString(), costs: sum('cost').toString(),
      names: entries.filter((e) => e.item === 'registered').map((e) => e.name), entries,
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Namesmith on http://localhost:${port}  price=${currentPrice()} tinybar`));
