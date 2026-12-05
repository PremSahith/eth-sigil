// ENS on Sepolia (ENSv2). Customer names are "subnames as resolver records": text records for
// <label>.<parent> written on the parent's resolver, so no subregistry or token is needed per customer.
import { createPublicClient, createWalletClient, http, toHex, namehash } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { normalize, packetToBytes } from 'viem/ens';

// Sepolia ENSv2 Universal Resolver (docs.ens.domains/learn/deployments). Override if ENS redeploys.
const UNIVERSAL_RESOLVER = process.env.ENS_UNIVERSAL_RESOLVER || '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe';

// PermissionedResolver setters take the DNS-encoded name; PublicResolverV2 keeps v1 namehash setters.
const ABI = {
  dns: [{ type: 'function', name: 'setText', stateMutability: 'nonpayable', inputs: [{ name: 'name', type: 'bytes' }, { name: 'key', type: 'string' }, { name: 'value', type: 'string' }], outputs: [] }],
  node: [{ type: 'function', name: 'setText', stateMutability: 'nonpayable', inputs: [{ name: 'node', type: 'bytes32' }, { name: 'key', type: 'string' }, { name: 'value', type: 'string' }], outputs: [] }],
};

const transport = http(process.env.SEPOLIA_RPC_URL);
export const pub = createPublicClient({ chain: sepolia, transport });
const account = () => privateKeyToAccount(process.env.SEPOLIA_PRIVATE_KEY);

export const fullName = (label) => normalize(`${label}.${process.env.ENS_PARENT_NAME}`);

export async function getText(name, key) {
  try { return await pub.getEnsText({ name, key, universalResolverAddress: UNIVERSAL_RESOLVER }); } catch { return null; }
}

export async function isTaken(label) {
  return !!(await getText(fullName(label), 'agent-context'));
}

// records: { key: value }. Sends one tx per record with manual nonces, waits for the last one.
export async function writeRecords(label, records) {
  const name = fullName(label);
  const resolver = process.env.ENS_RESOLVER || (await pub.getEnsResolver({ name: normalize(process.env.ENS_PARENT_NAME), universalResolverAddress: UNIVERSAL_RESOLVER }));
  const mode = process.env.ENS_SETTEXT_MODE === 'node' ? 'node' : 'dns';
  const target = mode === 'dns' ? toHex(packetToBytes(name)) : namehash(name);
  const acct = account();
  const wallet = createWalletClient({ account: acct, chain: sepolia, transport });
  let nonce = await pub.getTransactionCount({ address: acct.address, blockTag: 'pending' });
  const hashes = [];
  for (const [key, value] of Object.entries(records)) {
    hashes.push(await wallet.writeContract({ address: resolver, abi: ABI[mode], functionName: 'setText', args: [target, key, value], nonce: nonce++ }));
  }
  const receipts = await Promise.all(hashes.map((hash) => pub.waitForTransactionReceipt({ hash })));
  const failed = receipts.find((r) => r.status !== 'success');
  if (failed) throw new Error(`ENS tx reverted: ${failed.transactionHash}`);
  return { name, resolver, txs: hashes };
}
