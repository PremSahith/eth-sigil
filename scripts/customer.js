// Test customer: pays Namesmith over x402 from a SEPARATE Hedera account.
// usage: node scripts/customer.js <label> <https-endpoint> "<description>"
import 'dotenv/config';
import { wrapFetchWithPayment, x402Client, decodePaymentResponseHeader } from '@x402/fetch';
import { ExactHederaScheme } from '@x402/hedera/exact/client';
import { createClientHederaSigner, PrivateKey } from '@x402/hedera';

const [label, endpoint, description = 'Test agent that answers weather questions for any city.'] = process.argv.slice(2);
if (!label || !endpoint) { console.error('usage: node scripts/customer.js <label> <https-endpoint> "<description>"'); process.exit(1); }
const base = process.env.NAMESMITH_URL || 'http://localhost:3000';
const body = JSON.stringify({ label, description, endpoints: { web: endpoint } });

const signer = createClientHederaSigner(process.env.CUSTOMER_ACCOUNT_ID, PrivateKey.fromStringECDSA(process.env.CUSTOMER_PRIVATE_KEY), { network: 'hedera:testnet' });
const client = new x402Client().register('hedera:*', new ExactHederaScheme(signer))
  .setSpendControls({ allowedAssets: [{ network: 'hedera:testnet', asset: '0.0.0', maxAmountPerPayment: '300000000' }] }); // max 3 HBAR
const pay = wrapFetchWithPayment(fetch, client);

console.log('check:', await (await fetch(`${base}/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).json());
const res = await pay(`${base}/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
console.log(res.status, await res.json());
const paid = res.headers.get('PAYMENT-RESPONSE');
if (paid) console.log('payment:', decodePaymentResponseHeader(paid));
