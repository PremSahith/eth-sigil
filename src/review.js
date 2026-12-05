// Decides whether a name request is allowed: rules first, then endpoint check, then optional LLM.
import dns from 'node:dns/promises';
import net from 'node:net';

const RESERVED = ['official', 'support', 'admin', 'team', 'verify', 'wallet', 'airdrop', 'claim', 'refund',
  'ens', 'ethereum', 'vitalik', 'uniswap', 'hedera', 'hashgraph', 'coinbase', 'binance', 'metamask', 'openai',
  'anthropic', 'claude', 'google', 'ethglobal', 'namesmith'];

export function checkLabel(label) {
  if (typeof label !== 'string') return 'label must be a string';
  if (!/^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/.test(label)) return 'label must be 3-32 chars: a-z, 0-9, hyphen (not at ends)';
  const hit = RESERVED.find((w) => label.includes(w));
  if (hit) return `"${hit}" is reserved to prevent impersonation`;
  return null;
}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:');
}

// Pings a customer endpoint. Blocks non-https and private addresses so the server can't be used to probe internal hosts.
export async function pingEndpoint(url) {
  let u;
  try { u = new URL(url); } catch { return { live: false, reason: 'invalid URL' }; }
  if (u.protocol !== 'https:') return { live: false, reason: 'endpoint must be https' };
  try {
    const addrs = await dns.lookup(u.hostname, { all: true });
    if (addrs.some((a) => isPrivateIp(a.address))) return { live: false, reason: 'endpoint resolves to a private address' };
    const res = await fetch(u, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(5000) });
    return res.status < 500 ? { live: true } : { live: false, reason: `endpoint returned ${res.status}` };
  } catch (e) {
    return { live: false, reason: `endpoint unreachable (${e.cause?.code || e.name})` };
  }
}

// Optional LLM review. Without LLM_API_KEY it falls back to the description as-is.
async function llmReview({ label, description }) {
  if (!process.env.LLM_API_KEY) return { allow: true, context: description.slice(0, 500), usage: null };
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': process.env.LLM_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: process.env.LLM_MODEL || 'claude-haiku-5-5',
      max_tokens: 400,
      system: 'You review requests for ENS names for AI agents. Refuse names or descriptions that impersonate a real brand, person or project, or describe scams. Reply with JSON only: {"allow":boolean,"reason":string,"context":string}. "context" is a clean markdown capability summary (max 400 chars) for the agent-context record.',
      messages: [{ role: 'user', content: JSON.stringify({ label, description }) }],
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`LLM error ${res.status}`);
  const data = await res.json();
  const text = data.content?.find((c) => c.type === 'text')?.text || '';
  const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  return { allow: !!json.allow, reason: json.reason, context: String(json.context || description).slice(0, 500), usage: data.usage };
}

export async function review(body) {
  const { label, description, endpoints } = body || {};
  const labelErr = checkLabel(label);
  if (labelErr) return { allow: false, reason: labelErr };
  if (typeof description !== 'string' || description.length < 10 || description.length > 2000) return { allow: false, reason: 'description must be 10-2000 chars' };
  if (!endpoints || typeof endpoints !== 'object') return { allow: false, reason: 'endpoints must be an object like {"mcp":"https://..."}' };
  const entries = Object.entries(endpoints).filter(([p]) => ['mcp', 'a2a', 'web'].includes(p));
  if (!entries.length) return { allow: false, reason: 'give at least one endpoint: mcp, a2a or web' };

  const pings = await Promise.all(entries.map(async ([p, url]) => [p, url, await pingEndpoint(url)]));
  const dead = pings.find(([, , r]) => !r.live);
  if (dead) return { allow: false, reason: `${dead[0]} ${dead[2].reason}` };

  const ai = await llmReview({ label, description });
  if (!ai.allow) return { allow: false, reason: ai.reason || 'refused by AI review', usage: ai.usage };
  return { allow: true, context: ai.context, endpoints: Object.fromEntries(entries), usage: ai.usage };
}
