import assert from "node:assert/strict";
import { test } from "node:test";
import { authorizationFromHeader, nonceLedgerKey, paymentId } from "../src/index.ts";
import { AUTHORIZATION, HEADER } from "./fixtures.ts";

test("reads who pays whom, how much, and until when from a PAYMENT-SIGNATURE header", () => {
  assert.deepEqual(authorizationFromHeader(HEADER), AUTHORIZATION);
});

test("rejects a header that is not a Stellar payment", () => {
  const evm = Buffer.from(JSON.stringify({ x402Version: 2, accepted: { network: "eip155:8453" }, payload: {} }));
  assert.throws(() => authorizationFromHeader(evm.toString("base64")), /Not a Stellar payment/);
});

test("identifies a payment by network, payer and nonce", () => {
  assert.equal(paymentId(AUTHORIZATION), `stellar:testnet:${AUTHORIZATION.payer}:4798974014486572531`);
});

test("builds the temporary nonce entry key Soroban writes when a signature is spent", () => {
  const key = nonceLedgerKey(AUTHORIZATION.payer, AUTHORIZATION.nonce);
  assert.equal(key.type, "contractData");
  const again = nonceLedgerKey(AUTHORIZATION.payer, AUTHORIZATION.nonce);
  assert.equal(key.toXDR("base64"), again.toXDR("base64"));
  assert.notEqual(key.toXDR("base64"), nonceLedgerKey(AUTHORIZATION.payer, AUTHORIZATION.nonce + 1n).toXDR("base64"));
});
