// One-time: creates the HCS topic for the public ledger. Put the printed id in .env as HEDERA_TOPIC_ID.
import 'dotenv/config';
import { Client, PrivateKey, TopicCreateTransaction } from '@hashgraph/sdk';

const key = PrivateKey.fromStringECDSA(process.env.HEDERA_PRIVATE_KEY);
const client = Client.forTestnet().setOperator(process.env.HEDERA_ACCOUNT_ID, key);
// Submit key = our key, so only Namesmith can write to its own ledger.
const tx = await new TopicCreateTransaction({ topicMemo: 'Namesmith revenue/cost ledger', submitKey: key.publicKey }).execute(client);
const { topicId } = await tx.getReceipt(client);
console.log(`HEDERA_TOPIC_ID=${topicId}`);
console.log(`https://hashscan.io/testnet/topic/${topicId}`);
process.exit(0);
