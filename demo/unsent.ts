/**
 * Signs a payment and never sends it, to show the other two verdicts:
 * PENDING while the signature is still valid, UNPAID once it has expired.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { encodePaymentSignatureHeader } from "@x402/core/http";
import { authorizationFromHeader, connect, getPaymentStatus } from "../src/index.ts";
import { describeStatus } from "../src/format.ts";
import { fundedAccount } from "./accounts.ts";
import { testnetClient } from "./scenario.ts";
import { ASSET, NETWORK, PRICE } from "./settings.ts";

const UNSENT_PAYMENT_FILE = ".once/unsent-payment.txt";

/** Signs a real testnet payment that nobody will ever submit, and returns its PAYMENT-SIGNATURE header value. */
export async function signUnsentPayment(): Promise<string> {
  const [payer, payee] = await Promise.all([fundedAccount(), fundedAccount()]);
  const payload = await testnetClient(payer.secret()).createPaymentPayload({
    x402Version: 2,
    resource: { url: "https://example.com/report", description: "A market report", mimeType: "application/json" },
    accepts: [
      {
        scheme: "exact",
        network: NETWORK,
        asset: ASSET,
        amount: PRICE.toString(),
        payTo: payee.publicKey(),
        maxTimeoutSeconds: 60,
        extra: { areFeesSponsored: true },
      },
    ],
  });
  return encodePaymentSignatureHeader(payload);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const header = await signUnsentPayment();
  mkdirSync(".once", { recursive: true });
  writeFileSync(UNSENT_PAYMENT_FILE, header);
  const authorization = authorizationFromHeader(header);
  console.log(describeStatus(authorization, await getPaymentStatus(connect(NETWORK), authorization)));
  console.log(`\nIn about a minute the signature expires. Then run:  npm run once -- status ${UNSENT_PAYMENT_FILE}`);
}
