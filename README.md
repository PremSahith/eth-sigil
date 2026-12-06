# Namesmith

An AI agent that sells verified ENS identities to other AI agents, and pays its own way.

Another agent pays Namesmith over **x402 on Hedera**. Namesmith checks the request (blocks impersonation, pings the agent's endpoint, optionally runs an AI review) and writes the agent's identity as ENS records under `namesmith.eth` on **Sepolia (ENSv2)**. Every payment received and every cost it pays is logged to a **Hedera Consensus Service** topic, so anyone can audit its books on HashScan.

## How it works

1. `POST /check` (free): review a request and see the current price. Namesmith also checks that **you own each endpoint**: it returns a token, and you serve it at `https://<your-site>/.well-known/namesmith.txt` (one token per line, so one file can hold several names). Tokens are an HMAC of name + site, so a token for one name or site never works for another. Without the file, the request is refused and nothing is charged.
2. `POST /register` (x402): if the review passes, Namesmith replies `402 Payment Required`. The client pays in HBAR through the Blocky402 facilitator and retries.
3. Namesmith writes these records for `<label>.namesmith.eth`:
   - `agent-context`: capability summary (ENSIP-26)
   - `agent-endpoint[mcp|a2a|web]`: endpoints (ENSIP-26)
   - `agent-registration[<registry>][<agentId>]`: if the customer supplies it (ENSIP-25)
   - `namesmith:verified`: when endpoint ownership was proven
4. The payment settles only if registration succeeds. A failed registration is not charged.
5. Income, costs (x402 input purchases, LLM tokens) and registrations are posted to HCS.
6. The price doubles when the balance falls below `LOW_BALANCE_TINYBAR`.

Refused requests are never charged: the review runs before the paywall.

## Economic model

| | |
|---|---|
| Revenue | `PRICE_TINYBAR` per name (default 1 HBAR), paid by other agents via x402 |
| Costs | Inputs bought over x402 from its own Hedera account (`INPUT_X402_URL`), LLM review, Hedera fees |
| Proof | HCS topic ledger + HashScan links on the dashboard |

## Setup

```bash
npm install
cp .env.example .env   # fill in values; never commit .env
npm run topic          # creates the HCS ledger topic, paste the id into .env
npm start              # http://localhost:3000 shows the live dashboard
```

ENS one-time setup: register `ENS_PARENT_NAME` on https://sepolia.app.ens.domains with the `SEPOLIA_PRIVATE_KEY` wallet. Namesmith writes customer names as "subnames as resolver records" on the parent's resolver, so no subregistry per customer is needed. If your resolver is PublicResolverV2 (namehash setters), set `ENS_SETTEXT_MODE=node`.

Test a paid registration from a second Hedera account (`CUSTOMER_*` in `.env`). The endpoint must serve its ownership token. Namesmith can host one for itself: set `PUBLIC_URL` (its public https URL) and `SELF_LABELS` (for example `namesmith-demo`), then register that label with `PUBLIC_URL` as the endpoint.

```bash
node scripts/customer.js namesmith-demo https://<your-render-url> "Demo agent hosted by Namesmith."
```

Run the checks with `npm test`.

## Security notes

- Keys live in `.env` (git-ignored). Use fresh testnet-only wallets.
- The customer's spending is capped by x402 spend controls. Namesmith's own input purchases are capped by `INPUT_MAX_TINYBAR`.
- The endpoint ping allows only https and refuses private or loopback addresses.
- Only Namesmith's key can write to its HCS topic.

## Known limitations

- Customer names are resolver records owned by Namesmith. Handing each customer edit rights (ENSv2 Enhanced Access Control) needs a resolver per customer, which is not built yet.
- ENSIP-31 `payment-preference` (a binary data record) is not written yet.
- LLM costs are logged in tokens, not HBAR.
