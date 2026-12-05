// Public revenue/cost ledger on a Hedera Consensus Service topic.
import { Client, PrivateKey, TopicMessageSubmitTransaction } from '@hashgraph/sdk';

const MIRROR = 'https://testnet.mirrornode.hedera.com';
let client;

function hedera() {
  client ??= Client.forTestnet().setOperator(process.env.HEDERA_ACCOUNT_ID, PrivateKey.fromStringECDSA(process.env.HEDERA_PRIVATE_KEY));
  return client;
}

// entry: { kind: 'income'|'cost', item, amount, unit: 'tinybar'|'usd', tx?, name? }
export async function record(entry) {
  const msg = JSON.stringify({ ...entry, ts: new Date().toISOString() });
  const res = await new TopicMessageSubmitTransaction({ topicId: process.env.HEDERA_TOPIC_ID, message: msg }).execute(hedera());
  await res.getReceipt(hedera());
  return msg;
}

export async function readLedger(limit = 100) {
  const r = await fetch(`${MIRROR}/api/v1/topics/${process.env.HEDERA_TOPIC_ID}/messages?order=desc&limit=${limit}`);
  if (!r.ok) throw new Error(`mirror node ${r.status}`);
  const { messages = [] } = await r.json();
  return messages.flatMap((m) => {
    try { return [{ ...JSON.parse(Buffer.from(m.message, 'base64').toString()), seq: m.sequence_number }]; } catch { return []; }
  });
}

export async function balanceTinybar() {
  const r = await fetch(`${MIRROR}/api/v1/balances?account.id=${process.env.HEDERA_ACCOUNT_ID}`);
  const { balances = [] } = await r.json();
  return balances[0]?.balance ?? 0;
}
