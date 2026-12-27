import assert from "node:assert/strict";
import { test } from "node:test";
import { classify } from "../src/index.ts";
import { RECEIPT } from "./fixtures.ts";

const EXPIRES = 1000;
const observe = (overrides: Partial<Parameters<typeof classify>[0]>) =>
  classify({ nonceSpent: false, latestLedger: 990, expirationLedger: EXPIRES, searchComplete: false, ...overrides });

test("settled when the settlement transaction is found", () => {
  assert.deepEqual(observe({ receipt: RECEIPT, nonceSpent: true }), { state: "settled", receipt: RECEIPT });
});

test("settled when the nonce is spent, even before the transaction is located", () => {
  assert.deepEqual(observe({ nonceSpent: true }), { state: "settled" });
});

test("pending while the signature can still be used", () => {
  assert.deepEqual(observe({ latestLedger: 990 }), { state: "pending", ledgersLeft: 10 });
});

test("no longer pending once the expiration ledger itself has closed", () => {
  assert.deepEqual(observe({ latestLedger: EXPIRES, searchComplete: true }), { state: "unpaid" });
});

test("unpaid only when the whole validity window was searched", () => {
  assert.deepEqual(observe({ latestLedger: 1200, searchComplete: true }), { state: "unpaid" });
  assert.equal(observe({ latestLedger: 1200, searchComplete: false }).state, "unknown");
});
