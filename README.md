# once

**Exactly-once x402 payments on Stellar.** When a paid request fails, `once` asks the ledger what happened to the payment you already signed, so an agent never pays twice for one thing and never loses a payment it made.

This is not another x402 paywall. It is a small reliability layer that sits beside the x402 packages you already use, on either side of the connection, and needs no database, no contract and no change to the facilitator.

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) (14–29 December 2026).

**Demo video (2 min 12 s):** [watch on YouTube](https://youtu.be/WfURTJgGHMA), or [download the MP4](https://github.com/abhay-codes07/once-x402/releases/download/v1.0.0/once-demo.mp4). The clips in it are a real testnet run of the web console; narration is a synthetic voice.

![The web console after a run: the stock x402 client paid three times and got nothing, the once client paid once](docs/web-console.jpg)

## The problem

In x402 the payer signs a payment and hands it to the server, and a facilitator submits it. The payer never sees the chain. So when a paid request fails, the payer cannot tell which of these happened:

- the payment never went through, or
- the payment settled, and only the answer was lost (a timeout between server and facilitator, a dropped connection, a crash after settlement).

An agent that retries pays twice. An agent that gives up has paid for nothing. The official Stellar facilitator can itself return `success: false` for a transaction that still lands, when its confirmation polling runs out; this is reported upstream as [x402 #4900](https://github.com/x402-foundation/x402/issues/4900), and the wider retry problem as [#4253](https://github.com/x402-foundation/x402/issues/4253).

`npm run demo` reproduces this on testnet with the unmodified `@x402/fetch`, `@x402/express` and `@x402/stellar` packages and nothing faked: the seller is set to wait 2.5 seconds for its facilitator, a Stellar settlement takes longer, and the stock client ends up with **three payments on-chain and no report**.

## The idea

Stellar already records the answer. A Soroban authorization carries a nonce, and when the signature is spent the network writes a ledger entry keyed by `(payer, nonce)`. The signature also names the last ledger in which it is valid. So for any signed payment, anyone can read its fate from an RPC node, without trusting the facilitator or the server and without an indexer:

| Verdict | What the ledger shows | What to do |
|---|---|---|
| `settled` | the nonce entry exists; the transaction is found | do not pay again; present the same payment to get the resource |
| `pending` | no nonce entry, expiration ledger not closed yet | wait; do not pay again |
| `unpaid` | expiration ledger closed, no settlement in the validity window | the signature is dead; paying again is safe |

`once` turns that into three small tools.

## Who it is for

- **Agent and client developers** paying x402 endpoints on Stellar, who need retries that cannot double-spend.
- **API sellers** using the x402 Express middleware, who want a customer that was charged to get what they paid for instead of a support ticket.

## What is in the box

| Piece | Use |
|---|---|
| `payOnce` | A `fetch` that pays at most once per request. Journals each signature before sending it; after a failure it reads the ledger and redeems, waits, or re-signs accordingly. |
| `redeemSettled` | Wraps the stock x402 Express middleware. If the presented payment already settled on-chain for the right price, and the presenter proves they hold the payer's key, it delivers the resource. Each payment buys one response. |
| `once` CLI | `once status <payment>` and `once receipt <tx-hash>`. |
| MCP server | Tools `payment_status` and `payment_receipt`, so an agent can check before it retries. |
| Web console | `npm run web`: watch the double payment happen live on testnet next to the fix, then inspect any payment. |

### Client

```ts
import { x402Client } from "@x402/core/client";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import { fileJournal, keypairSigner, payOnce } from "./src/index.ts";

const secret = process.env.STELLAR_SECRET!;
const client = new x402Client().register("stellar:*", new ExactStellarScheme(createEd25519Signer(secret, "stellar:testnet")));

const fetchPayingOnce = payOnce({
  client,
  journal: fileJournal(".once/journal.json"),
  proveWith: keypairSigner(secret), // lets a server check that a settled payment is yours
});
const response = await fetchPayingOnce("https://api.example.com/report");
```

If the ledger shows the payment settled but the server still refuses, `payOnce` throws `PaidNotDeliveredError` carrying the receipt (transaction hash, ledger, amount) and keeps the payment in the journal, so the next call redeems it instead of paying again.

### Server

```ts
import { redeemSettled } from "./src/index.ts";

const charge = paymentMiddleware(routes, resourceServer); // from @x402/express, unchanged
const price = { network: "stellar:testnet", payTo, asset, amount: 1_000_000n };

app.use(redeemSettled({ terms: (req) => (req.path === "/report" ? price : undefined) }, charge));
```

## How to run

Requirements: Node.js 22.12 or later and an internet connection. No environment variables or secrets are needed: the demo creates throwaway testnet accounts and funds them from Friendbot.

```bash
npm install
npm run demo
```

The demo takes about a minute. It starts a paid API and a real x402 facilitator on localhost. The API is given one ordinary setting, `HTTPFacilitatorClient({ timeoutMs: 2500 })`: it waits 2.5 seconds for its facilitator. A Stellar settlement waits for a ledger to close, which takes longer, so the API answers with an error while the payment lands anyway. Two agents then buy the same report. Expected output ends with:

```
Result

  Stock x402
    reports delivered: 0    payments on-chain: 3
      https://stellar.expert/explorer/testnet/tx/b8145555...
      https://stellar.expert/explorer/testnet/tx/0cb9eaa9...
      https://stellar.expert/explorer/testnet/tx/a778ff99...

  With once
    reports delivered: 1    payments on-chain: 1
      https://stellar.expert/explorer/testnet/tx/9edcbdc2...

The stock client paid 3 times and got nothing. With once, the same failure cost one payment for one report.
```

The payment counts are read from the token contract's events on testnet, not from the demo's own bookkeeping. The process exits non-zero if `once` does not deliver one report for one payment.

Because the failure is real, ledger timing decides it. Now and then a settlement beats the 2.5 seconds and the stock client is simply served; the demo says so and you can run it again. For a run that fails the same way every time, `npm run demo:lost-reply` drops the facilitator's reply to the first settlement on purpose: the stock client then gets one report for two payments.

### Against the hosted OpenZeppelin facilitator

By default the demo runs its own facilitator, so it works with no setup. To settle through the hosted OpenZeppelin facilitator that the Stellar docs recommend, get a free testnet key (no sign-in) and put it in `.env`:

```bash
cp .env.example .env
curl https://channels.openzeppelin.com/testnet/gen     # prints {"apiKey":"..."}; paste it into .env
npm run demo
```

The log then reads `payments are settled by the hosted facilitator at channels.openzeppelin.com`, and the result is the same: the stock client pays repeatedly, `once` pays one time. Those settlements are fee-bumped and submitted from OpenZeppelin's channel accounts, which `once receipt` shows as separate "submitted by" and "fee paid by" accounts.

### In a browser

To watch the same run in a browser, and inspect payments afterwards:

```bash
npm run web              # then open http://localhost:4040
```

The web console runs both scenarios side by side and streams each step. Its inspector takes a `PAYMENT-SIGNATURE` header or a transaction hash and shows the verdict; "Sign one and never send it" creates a payment you can watch go from `pending` to `unpaid`. Stop the terminal demo before starting a run in the browser, since both use ports 4021–4032.

Other commands:

```bash
npm test                 # 38 unit tests, offline
npm run typecheck

npm run once -- status .once/settled-payment.txt   # the payment the demo just made: SETTLED
npm run demo:unsent                                # signs a payment and never sends it: PENDING
npm run once -- status .once/unsent-payment.txt    # a minute later: UNPAID
npm run once -- receipt <tx-hash>                  # decode any settled payment
npm run once -- receipt <tx-hash> --network pubnet

npm run mcp              # MCP server on stdio
```

MCP client configuration:

```json
{ "mcpServers": { "once": { "command": "npx", "args": ["tsx", "src/mcp.ts"], "cwd": "/path/to/this/repo" } } }
```

## On-chain evidence

Everything runs on Stellar testnet (Protocol 30). No contract is deployed: `once` reads state the protocol already writes. Payments in the demo are test XLM moved through its Stellar Asset Contract, `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`.

Transactions from `npm run demo` on 27 December 2026. In each run the API gave up on every settlement after 2.5 seconds, and every one of them landed.

Each hash links to stellar.expert. If its testnet pages fail to load, as they did for a while on 27 December, the Horizon link beside it returns the same transaction from SDF's own API, and `npm run once -- receipt <hash>` decodes it from Stellar RPC.

With the demo's own facilitator:

| What | Transaction (stellar.expert) | Same transaction, raw |
|---|---|---|
| Stock x402, first payment, no report | [`b814555569e7f20260b086fb8ff131b9f574e2c25a8fa935ee633e7e33642ebc`](https://stellar.expert/explorer/testnet/tx/b814555569e7f20260b086fb8ff131b9f574e2c25a8fa935ee633e7e33642ebc) | [Horizon](https://horizon-testnet.stellar.org/transactions/b814555569e7f20260b086fb8ff131b9f574e2c25a8fa935ee633e7e33642ebc) |
| Stock x402, second payment, no report | [`0cb9eaa9ccba99123600f0e385cacd74fc3718c8e65d42f127df8a27a376d4cd`](https://stellar.expert/explorer/testnet/tx/0cb9eaa9ccba99123600f0e385cacd74fc3718c8e65d42f127df8a27a376d4cd) | [Horizon](https://horizon-testnet.stellar.org/transactions/0cb9eaa9ccba99123600f0e385cacd74fc3718c8e65d42f127df8a27a376d4cd) |
| Stock x402, third payment, no report | [`a778ff9966c46c3c565b9aaec60ab698b3a535552f6cebe9f21ff71fcd5238c2`](https://stellar.expert/explorer/testnet/tx/a778ff9966c46c3c565b9aaec60ab698b3a535552f6cebe9f21ff71fcd5238c2) | [Horizon](https://horizon-testnet.stellar.org/transactions/a778ff9966c46c3c565b9aaec60ab698b3a535552f6cebe9f21ff71fcd5238c2) |
| With `once`, the only payment, redeemed for the report | [`9edcbdc218691b5fdb12588f5507f4fb3fe42af69adca054f88f3835b249f9cf`](https://stellar.expert/explorer/testnet/tx/9edcbdc218691b5fdb12588f5507f4fb3fe42af69adca054f88f3835b249f9cf) | [Horizon](https://horizon-testnet.stellar.org/transactions/9edcbdc218691b5fdb12588f5507f4fb3fe42af69adca054f88f3835b249f9cf) |

Settled by the hosted OpenZeppelin facilitator (fee-bumped, through its Channels service):

| What | Transaction (stellar.expert) | Same transaction, raw |
|---|---|---|
| Stock x402, first payment, no report | [`855eae3a47502de0ed767baab5eee30f113b058d605244cb56f41b2060db04bc`](https://stellar.expert/explorer/testnet/tx/855eae3a47502de0ed767baab5eee30f113b058d605244cb56f41b2060db04bc) | [Horizon](https://horizon-testnet.stellar.org/transactions/855eae3a47502de0ed767baab5eee30f113b058d605244cb56f41b2060db04bc) |
| Stock x402, second payment, no report | [`a712a448bd88c696d0b05fd684fb371d7eeaa27abafe78fe8a97186a2ed4d6fc`](https://stellar.expert/explorer/testnet/tx/a712a448bd88c696d0b05fd684fb371d7eeaa27abafe78fe8a97186a2ed4d6fc) | [Horizon](https://horizon-testnet.stellar.org/transactions/a712a448bd88c696d0b05fd684fb371d7eeaa27abafe78fe8a97186a2ed4d6fc) |
| Stock x402, third payment, no report | [`fe4524fb4afa8e791e51ac5124fc403925beb15b5aa95f8d3447cc6f59bb77c8`](https://stellar.expert/explorer/testnet/tx/fe4524fb4afa8e791e51ac5124fc403925beb15b5aa95f8d3447cc6f59bb77c8) | [Horizon](https://horizon-testnet.stellar.org/transactions/fe4524fb4afa8e791e51ac5124fc403925beb15b5aa95f8d3447cc6f59bb77c8) |
| With `once`, the only payment, redeemed for the report | [`cd00dfe9dde72775c844ce77e9741e9c769b1fc5c3e5552faf58ac8549d9fdf9`](https://stellar.expert/explorer/testnet/tx/cd00dfe9dde72775c844ce77e9741e9c769b1fc5c3e5552faf58ac8549d9fdf9) | [Horizon](https://horizon-testnet.stellar.org/transactions/cd00dfe9dde72775c844ce77e9741e9c769b1fc5c3e5552faf58ac8549d9fdf9) |

In each table the first three share a payer and payee: one agent paying three times for a report it never got. Stellar RPC keeps about seven days of history, so after that `once receipt` on these hashes reports "not found"; the explorer links keep working.

## How it works

```
src/
  authorization.ts   PAYMENT-SIGNATURE header or transaction -> payer, payee, asset, amount, nonce, expiration ledger
  nonce.ts           the (payer, nonce) ledger key, and whether it is live
  receipt.ts         decode a settled payment; find the transaction that spent an authorization
  status.ts          settled | pending | unpaid | unknown   (classify() is pure)
  client/payOnce.ts  the exactly-once fetch       client/journal.ts      write-ahead record of signed payments
  server/redeem.ts   the Express wrapper          server/redemptions.ts  one response per payment
  proof.ts           the payer's signed proof that a settled payment is theirs
  cli.ts  mcp.ts  format.ts
demo/                paid API with a short facilitator timeout, facilitator, the two agents
web/                 the web console: a small Express server and a static page, no build step
test/                unit tests; test/fixtures holds one real, expired testnet payment
```

A status check is one `getLedgerEntries` call for the nonce. If the nonce is spent or the signature has expired, it adds one `getEvents` call for transfers from payer to payee over the validity window, and reads candidate transactions until one carries the same nonce. A failed transaction rolls back its nonce, so "failed on-chain" correctly reads as `pending` or `unpaid`, never `settled`.

The server never trusts the nonce alone. A caller could present a header reusing one of their own spent nonces, so `redeemSettled` requires the actual transaction and checks its payee, asset and amount against the route's price.

It does not trust the payment header alone either. Once a payment has settled, its signed authorization is public on the ledger and anyone could copy it into a header. So `payOnce` adds an `X-Once-Proof` header: a timestamp and a signature, made with the payer's key in Stellar's signed-message format (SEP-53), over the payment's id, the request's method and path, and the time. `redeemSettled` honours a settled payment only when that signature verifies against the payer's address and is less than five minutes old; otherwise it answers `403 payer_proof_required`.

## Related work, and what is different here

The problem is known, and other people are working on it. This is where `once` sits.

- **x402 `payment-identifier` extension.** The client sends an idempotency key and the server caches the response under it. It needs the server to support it, and it cannot help when the cache was never written or when the client signs a fresh payment.
- **[x402 #4094](https://github.com/x402-foundation/x402/pull/4094)** proposes holding the signed payment and reconciling before signing again in the EVM fetch client. `payOnce` is that idea for Stellar, where the ledger gives a stronger answer.
- **[Encore402](https://github.com/encore402/encore402)**, another entry in this hackathon, tackles the same lost-reply failure from the seller's side: Rust middleware with PostgreSQL that stores encrypted responses under idempotency keys and recovers them by scanning events. It is a larger system and has more testnet evidence than this project, including USDC settlements.
- **[x402-lens](https://github.com/Zedit42/x402-lens)** is a read-only diagnostic that checks the ledger before calling a payment failed.

What `once` does differently:

1. **It reads the nonce entry directly.** One `getLedgerEntries` call says whether a signature was spent. No event scan is needed for the common case, and no stored state at all.
2. **It proves the negative.** `unpaid` is a verdict, not a timeout: the expiration ledger has closed and the validity window holds no settlement, so signing again cannot double-pay. `pending` says the opposite just as firmly.
3. **The client is protected on its own.** `payOnce` needs nothing from the server or facilitator. Against a server that has never heard of `once`, the agent still pays at most once and holds a receipt for the payment that was not delivered.
4. **It is small.** About 1,000 lines of TypeScript over the official x402 packages, with no database, no contract and no service to run.

## What is unfinished, mocked or untested

- **One seller setting causes the failure.** The demo's API uses a 2.5 second facilitator timeout, far below the x402 default of 90 seconds, so that every settlement outlasts it. Nothing else is altered: the packages, the facilitator and the payments are real. A seller with the default timeout would see this failure only when a facilitator or the network is slow. `npm run demo:lost-reply` is the one mode that injects a fault.
- **Testnet only.** `stellar:pubnet` is configured and the RPC calls are the same, but no mainnet payment has been made or decoded with this code. A scan of 251 recent mainnet USDC transfers found none shaped like an x402 payment to test against.
- **x402 `exact` scheme only.** MPP charge payments use the same Soroban authorization and should decode with `authorizationFromTransaction`, but MPP is not wired in or tested. MPP channels are out of scope: their payments are off-chain.
- **History limit.** Verdicts rely on RPC history (about seven days by default). Older expired payments return `unknown` rather than a guess. `unpaid` is only given when every ledger of the signature's validity window was read from a node that had reached the expiration ledger. The window comes from the payment's own `maxTimeoutSeconds`, with a floor of 720 ledgers (about an hour); a bare transaction with no stated timeout and a longer validity than that could be misjudged.
- **The payer's proof covers ordinary accounts only.** It is an ed25519 signature checked against a `G...` address. A payer that is a smart account has no single key to check, so its settled payments are not redeemed. A proof can be replayed for five minutes by someone who intercepts it, but only for the same payment and route, and a payment is redeemed once.
- **A reply lost after a normal delivery is not recovered.** If the server sent the paid response and it was lost on the way, the payment counts as used and a retry gets `409`. The agent still pays only once and holds the receipt (`PaidNotDeliveredError`), but re-serving a response needs the server to store it, which `once` does not do. That journal entry then stays until it is removed by hand.
- **Stores are simple.** The journal and redemption stores are in-memory by default, so they forget on restart; `fileJournal` and `fileRedemptions` keep one JSON file each, written atomically. A second presentation of a payment that is still being served is refused, but only within one process; a server running several instances needs a shared store.
- **A request is identified by method, URL and text body.** Binary or streamed bodies are not hashed, so two such requests to one URL share a journal entry.
- **Plain accounts only.** Smart-account payers (delegated credentials) and muxed payee addresses are parsed but untested. When the payee or payer is the asset's issuer the token emits `burn` or `mint` instead of `transfer`; the search looks for those too, but that path has not been run against a real payment.
- **XLM in the demo, not USDC.** x402 defaults to USDC, but testnet USDC needs a trustline and a faucet behind a captcha, so the demo pays in test XLM to stay one command. The code is asset-agnostic.
- **The web console is a local tool.** It has no authentication and starts real testnet runs; do not expose it to the internet.
- **No published package.** Import from `src/` for now.

## License

MIT
