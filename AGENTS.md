# AGENTS.md

`once` makes x402 payments on Stellar exactly-once by reading a signed payment's fate from the ledger. See README.md for the idea.

## Run

- Node.js 22.12+. No build step (TypeScript runs through `tsx`). Nothing needs configuring.
- Optional: `FACILITATOR_URL` and `FACILITATOR_API_KEY` in `.env` (see `.env.example`) make the demo settle through a hosted facilitator instead of its own. `.env` is git-ignored; never commit a key.
- `npm install`
- `npm run demo` — the one command that shows the product. Needs internet (Stellar testnet RPC and Friendbot). Takes about a minute, uses ports 4021, 4022, 4031 and 4032, exits 0 when `once` delivers one report for one payment. The failure is a real timeout, so occasionally the stock client is served in time; the output says so. `npm run demo:lost-reply` injects the failure instead and is deterministic.
- `npm run web` — the same demo in a browser at http://localhost:4040, plus a payment inspector. Do not run it at the same time as `npm run demo`; they share ports.
- `npm test` — unit tests, offline.
- `npm run typecheck`

## Layout

- `src/authorization.ts`, `nonce.ts`, `receipt.ts`, `status.ts` — read-only core. `classify()` in `status.ts` is pure; change verdict rules there and in `test/status.test.ts`.
- `src/client/` — `payOnce` and its journal. `src/server/` — `redeemSettled` and its redemption store. `src/proof.ts` — the payer's signed proof, sent by one and checked by the other.
- `src/cli.ts`, `src/mcp.ts` — thin entry points over the core; keep logic out of them.
- `demo/` — not part of the library. `demo/scenario.ts` runs one scenario and emits events; `demo/facilitator.ts` holds the local and hosted facilitators and serves them over HTTP; `Failure` in `demo/scenario.ts` chooses between the real timeout and the injected lost reply.
- `web/` — `server.ts` streams scenarios over server-sent events; `public/` is plain HTML, CSS and JS with no build step.

## Conventions

- `@stellar/stellar-sdk` 17 exposes XDR as plain properties (`entry.credentials.addressV2`, not `entry.credentials()`), and amounts and nonces as `bigint`.
- Network access goes through a `Chain` from `connect()`; functions that need the ledger take it as their first argument.
- `payOnce` and `redeemSettled` accept `readStatus` so tests run without a network. Do not add network calls to unit tests.
- Verdicts must never guess: if the ledger cannot prove it, return `unknown`.
