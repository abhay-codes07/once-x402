import { readFileSync } from "node:fs";
import { decodePaymentSignatureHeader } from "@x402/core/http";
import type { PaymentAuthorization, Receipt } from "../src/index.ts";

/** A real testnet payment that was signed and never sent. It expired at ledger 6461527. */
export const HEADER = readFileSync(new URL("./fixtures/unsent-payment.txt", import.meta.url), "utf8").trim();
export const PAYLOAD = decodePaymentSignatureHeader(HEADER);

export const AUTHORIZATION: PaymentAuthorization = {
  network: "stellar:testnet",
  payer: "GDXSTWRAUT3MCSN4MZWLKNW4JAJ2XA2V2LBM7MF3EAQR3YFJD4VF7KT2",
  payee: "GC6NKZVLGUL6HCYB66UQDZ467ZSVZDRCX4FQI7NI6TBIIGA73CRXV5CI",
  asset: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  amount: 1_000_000n,
  nonce: 4798974014486572531n,
  expirationLedger: 6461527,
  validityLedgers: 60,
};

export const RECEIPT: Receipt = {
  ...AUTHORIZATION,
  txHash: "ab".repeat(32),
  ledger: 6461520,
  closedAt: "2026-12-27T00:30:00.000Z",
  submitter: "GD67F6VIFXFW6U5SY7GAXWHSGPC7D7G5V6YJM6ZEIU7TBH4VRUQ2CJUQ",
  explorerUrl: "https://stellar.expert/explorer/testnet/tx/" + "ab".repeat(32),
};
