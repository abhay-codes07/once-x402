/**
 * Runs the same failure twice on Stellar testnet and prints what each client did.
 *
 * The failure: a payment settles on-chain, but the API never learns that it
 * did, so it answers with an error although the payer was charged.
 *
 *   npm run demo               the API's facilitator timeout is shorter than a settlement (nothing faked)
 *   npm run demo:lost-reply    the facilitator's reply is dropped on purpose (deterministic)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { explorerTxUrl } from "../src/index.ts";
import { runScenario, SELLER_TIMEOUT_MS, type DemoEvent, type Failure, type Outcome } from "./scenario.ts";
import { NETWORK } from "./settings.ts";

const SETTLED_PAYMENT_FILE = ".once/settled-payment.txt";

const print = (event: DemoEvent) => console.log(`    [${event.actor}] ${event.text}`);

function report(title: string, outcome: Outcome): void {
  console.log(`\n  ${title}`);
  console.log(`    reports delivered: ${outcome.delivered ? 1 : 0}    payments on-chain: ${outcome.payments.length}`);
  for (const txHash of outcome.payments) console.log(`      ${explorerTxUrl(NETWORK, txHash)}`);
}

const failure: Failure = process.argv[2] === "lost-reply" ? "lost-reply" : "timeout";
console.log(
  failure === "timeout"
    ? `\nThe failure: the API waits ${SELLER_TIMEOUT_MS / 1000} s for its facilitator, and a settlement takes longer than that.`
    : "\nThe failure: the facilitator's reply to the first settlement is lost.",
);

console.log("\n1. Stock x402 client and server.");
const stock = await runScenario("stock", 4021, print, failure);

console.log("\n2. Same failure, with payOnce on the client and redeemSettled on the server.");
const once = await runScenario("once", 4031, print, failure);

console.log("\nResult");
report("Stock x402", stock);
report("With once", once);

if (once.paymentHeader) {
  mkdirSync(".once", { recursive: true });
  writeFileSync(SETTLED_PAYMENT_FILE, once.paymentHeader);
}

const stockOverpaid = stock.payments.length >= 2;
const oncePaidOnce = once.payments.length === 1 && once.delivered;
const times = (count: number) => (count === 2 ? "twice" : `${count} times`);

if (stockOverpaid && oncePaidOnce) {
  console.log(
    `\nThe stock client paid ${times(stock.payments.length)} and got ${stock.delivered ? "one report" : "nothing"}. ` +
      `With once, the same failure cost one payment for one report.\n` +
      `Check the payment yourself:  npm run once -- status ${SETTLED_PAYMENT_FILE}\n`,
  );
} else if (oncePaidOnce && failure === "timeout") {
  console.log(
    "\nThis time the facilitator answered the stock client within the timeout, so nothing went wrong for it.\n" +
      "Ledger timing decides that. Run it again, or use  npm run demo:lost-reply  for a run that always fails the same way.\n",
  );
} else {
  console.log("\nUnexpected outcome: once did not deliver one report for one payment. See the log above.\n");
}
process.exit(oncePaidOnce && (stockOverpaid || failure === "timeout") ? 0 : 1);
