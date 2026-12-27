/**
 * Runs the same failure twice on Stellar testnet and prints what each client did.
 *
 * The failure: the facilitator settles the payment on-chain, but its reply to
 * the API is lost. The API answers with an error although the payer was charged.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { explorerTxUrl } from "../src/index.ts";
import { runScenario, type DemoEvent, type Outcome } from "./scenario.ts";
import { NETWORK } from "./settings.ts";

const SETTLED_PAYMENT_FILE = ".once/settled-payment.txt";

const print = (event: DemoEvent) => console.log(`    [${event.actor}] ${event.text}`);

function report(title: string, outcome: Outcome): void {
  console.log(`\n  ${title}`);
  console.log(`    reports delivered: ${outcome.delivered ? 1 : 0}    payments on-chain: ${outcome.payments.length}`);
  for (const txHash of outcome.payments) console.log(`      ${explorerTxUrl(NETWORK, txHash)}`);
}

console.log("\n1. Stock x402 client and server. The facilitator's reply to the first settlement is lost.");
const stock = await runScenario("stock", 4021, print);

console.log("\n2. Same failure, with payOnce on the client and redeemSettled on the server.");
const once = await runScenario("once", 4031, print);

console.log("\nResult");
report("Stock x402", stock);
report("With once", once);

if (once.paymentHeader) {
  mkdirSync(".once", { recursive: true });
  writeFileSync(SETTLED_PAYMENT_FILE, once.paymentHeader);
}

const proved = stock.payments.length === 2 && once.payments.length === 1 && once.delivered;
console.log(
  proved
    ? `\nThe stock client paid twice for one report. With once, the same failure cost one payment.\n` +
        `Check the payment yourself:  npm run once -- status ${SETTLED_PAYMENT_FILE}\n`
    : "\nUnexpected outcome: the demo did not reproduce the double payment. See the log above.\n",
);
process.exit(proved ? 0 : 1);
