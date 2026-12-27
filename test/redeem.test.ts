import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import express from "express";
import { Keypair } from "@stellar/stellar-sdk";
import {
  createProof,
  keypairSigner,
  PROOF_HEADER,
  redeemSettled,
  REDEEMED_HEADER,
  type PaymentStatus,
  type PaymentTerms,
} from "../src/index.ts";
import { AUTHORIZATION, HEADER, PAYER, RECEIPT } from "./fixtures.ts";

/** The headers payOnce sends: the payment, and a proof signed with the payer's key. */
async function proven(signer = PAYER): Promise<Record<string, string>> {
  const proof = await createProof(keypairSigner(signer.secret()), AUTHORIZATION, { method: "GET", path: "/report" });
  return { "PAYMENT-SIGNATURE": HEADER, [PROOF_HEADER]: proof };
}

const TERMS: PaymentTerms = {
  network: AUTHORIZATION.network,
  payTo: AUTHORIZATION.payee,
  asset: AUTHORIZATION.asset,
  amount: AUTHORIZATION.amount,
};

/** Runs an API whose stand-in payment middleware always answers with `chargeStatus`. */
async function api(status: PaymentStatus, options: { terms?: PaymentTerms; chargeStatus?: number } = {}) {
  const { terms = TERMS, chargeStatus = 402 } = options;
  const app = express();
  const charge: express.RequestHandler = (_request, response, next) =>
    chargeStatus === 200 ? next() : void response.status(chargeStatus).json({ charged: true });
  app.use(redeemSettled({ terms: () => terms, readStatus: async () => status }, charge));
  app.get("/report", (_request, response) => void response.json({ report: true }));
  const listener = app.listen(0);
  const url = `http://localhost:${(listener.address() as AddressInfo).port}/report`;
  const get = async () => fetch(url, { headers: await proven() });
  const getWith = (headers: Record<string, string>) => fetch(url, { headers });
  return { get, getWith, close: () => listener.close() };
}

test("delivers when the presented payment already settled on the ledger", async () => {
  const server = await api({ state: "settled", receipt: RECEIPT });
  const response = await server.get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get(REDEEMED_HEADER), RECEIPT.txHash);
  server.close();
});

test("a settled payment buys exactly one response", async () => {
  const server = await api({ state: "settled", receipt: RECEIPT });
  assert.equal((await server.get()).status, 200);
  const replay = await server.get();
  assert.equal(replay.status, 409);
  assert.equal((await replay.json()).error, "payment_already_redeemed");
  server.close();
});

test("hands unsettled payments to the payment middleware", async () => {
  for (const state of ["pending", "unpaid"] as const) {
    const status: PaymentStatus = state === "pending" ? { state, ledgersLeft: 5 } : { state };
    const server = await api(status);
    assert.equal((await server.get()).status, 402);
    server.close();
  }
});

test("does not redeem a settled payment that was for a different price", async () => {
  const server = await api({ state: "settled", receipt: RECEIPT }, { terms: { ...TERMS, amount: 5_000_000n } });
  assert.equal((await server.get()).status, 402);
  server.close();
});

test("does not redeem when the settlement on the ledger differs from the presented payment", async () => {
  const other = { ...RECEIPT, payee: AUTHORIZATION.payer };
  const server = await api({ state: "settled", receipt: other });
  assert.equal((await server.get()).status, 402);
  server.close();
});

test("a payment delivered the normal way cannot be redeemed afterwards", async () => {
  let status: PaymentStatus = { state: "pending", ledgersLeft: 5 };
  const app = express();
  app.use(redeemSettled({ terms: () => TERMS, readStatus: async () => status }, (_request, _response, next) => next()));
  app.get("/report", (_request, response) => void response.json({ report: true }));
  const listener = app.listen(0);
  const url = `http://localhost:${(listener.address() as AddressInfo).port}/report`;
  const get = async () => fetch(url, { headers: await proven() });

  assert.equal((await get()).status, 200);
  status = { state: "settled", receipt: RECEIPT };
  assert.equal((await get()).status, 409);
  listener.close();
});

test("refuses a second presentation while the first is still being served", async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const app = express();
  const slowCharge: express.RequestHandler = async (_request, _response, next) => (await held, next());
  app.use(redeemSettled({ terms: () => TERMS, readStatus: async () => ({ state: "pending", ledgersLeft: 5 }) }, slowCharge));
  app.get("/report", (_request, response) => void response.json({ report: true }));
  const listener = app.listen(0);
  const url = `http://localhost:${(listener.address() as AddressInfo).port}/report`;
  const get = async () => fetch(url, { headers: await proven() });

  const first = get();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const second = await get();
  assert.equal(second.status, 409);
  assert.equal((await second.json()).error, "payment_in_progress");
  release();
  assert.equal((await first).status, 200);
  listener.close();
});

test("a redemption whose handler fails does not use the payment up", async () => {
  let failing = true;
  const app = express();
  const charge: express.RequestHandler = (_request, response) => void response.status(402).json({});
  app.use(redeemSettled({ terms: () => TERMS, readStatus: async () => ({ state: "settled", receipt: RECEIPT }) }, charge));
  app.get("/report", (_request, response) => void (failing ? response.status(500).json({}) : response.json({ report: true })));
  const listener = app.listen(0);
  const get = async () =>
    fetch(`http://localhost:${(listener.address() as AddressInfo).port}/report`, { headers: await proven() });

  assert.equal((await get()).status, 500);
  failing = false;
  assert.equal((await get()).status, 200);
  assert.equal((await get()).status, 409);
  listener.close();
});

test("a settled payment is not honoured without proof from its payer", async () => {
  const server = await api({ state: "settled", receipt: RECEIPT });
  // Everything in the payment header can be copied from the ledger once it has settled.
  const copied = await server.getWith({ "PAYMENT-SIGNATURE": HEADER });
  const forged = await server.getWith(await proven(Keypair.random()));
  const payer = await server.get();
  server.close();
  assert.equal(copied.status, 403);
  assert.equal(forged.status, 403);
  assert.equal(payer.status, 200);
});
