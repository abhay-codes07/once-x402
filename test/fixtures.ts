import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { decodePaymentSignatureHeader } from "@x402/core/http";
import type { PaymentAuthorization, Receipt } from "../src/index.ts";

/** The payer of the fixture payment: a test key made from a fixed seed, never used for anything of value. */
export const PAYER = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 1));

/** A real testnet payment that PAYER signed and never sent. It expired at ledger 6462546. */
export const HEADER = readFileSync(new URL("./fixtures/unsent-payment.txt", import.meta.url), "utf8").trim();
export const PAYLOAD = decodePaymentSignatureHeader(HEADER);

export const AUTHORIZATION: PaymentAuthorization = {
  network: "stellar:testnet",
  payer: "GCFIRY65OQE7DFP5KLNS2PF2LVZMUZYJX4OZIEQ36N2IQANUB5XVYOJR",
  payee: "GA7BXY5IT5DASATLKHDT24AUNSB5BJI2Z3BW6WHJA3LQNU2BX5O6MFK5",
  asset: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  amount: 1_000_000n,
  nonce: 4155738803718458961n,
  expirationLedger: 6462546,
  validityLedgers: 60,
};

export const RECEIPT: Receipt = {
  ...AUTHORIZATION,
  txHash: "ab".repeat(32),
  ledger: 6462540,
  closedAt: "2026-12-27T00:30:00.000Z",
  submitter: "GD67F6VIFXFW6U5SY7GAXWHSGPC7D7G5V6YJM6ZEIU7TBH4VRUQ2CJUQ",
  explorerUrl: "https://stellar.expert/explorer/testnet/tx/" + "ab".repeat(32),
};
