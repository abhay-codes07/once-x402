import assert from "node:assert/strict";
import { test } from "node:test";
import type { x402Client } from "@x402/core/client";
import { encodePaymentRequiredHeader } from "@x402/core/http";
import {
  keypairSigner,
  memoryJournal,
  PaidNotDeliveredError,
  payOnce,
  PROOF_HEADER,
  verifyProof,
  type PaymentStatus,
} from "../src/index.ts";
import { AUTHORIZATION, HEADER, PAYER, PAYLOAD, RECEIPT } from "./fixtures.ts";

const URL = "https://api.example/report";

/** A client that counts how many payments it is asked to sign. */
function countingClient() {
  const state = { signed: 0 };
  const client = { createPaymentPayload: async () => (state.signed++, PAYLOAD) } as unknown as x402Client;
  return { client, state };
}

const paymentRequired = () =>
  new Response("{}", {
    status: 402,
    headers: {
      "PAYMENT-REQUIRED": encodePaymentRequiredHeader({
        x402Version: 2,
        resource: { url: URL, description: "", mimeType: "application/json" },
        accepts: [PAYLOAD.accepted],
      }),
    },
  });

/** A server that answers paid requests with the given statuses, in order. */
function server(...paidAnswers: number[]) {
  const paidRequests: string[] = [];
  const fetch = async (_url: string | URL | Request, init?: RequestInit) => {
    const header = new Headers(init?.headers).get("payment-signature");
    if (!header) return paymentRequired();
    paidRequests.push(header);
    return new Response("report", { status: paidAnswers[paidRequests.length - 1] ?? 200 });
  };
  return { fetch: fetch as typeof globalThis.fetch, paidRequests };
}

const statuses = (...sequence: PaymentStatus[]) => {
  let index = 0;
  return async () => sequence[Math.min(index++, sequence.length - 1)]!;
};

test("pays once when nothing goes wrong", async () => {
  const { client, state } = countingClient();
  const api = server(200);
  const response = await payOnce({ client, fetch: api.fetch, readStatus: statuses({ state: "unpaid" }) })(URL);
  assert.equal(response.status, 200);
  assert.equal(state.signed, 1);
});

test("redeems the same payment instead of signing a second one when it already settled", async () => {
  const { client, state } = countingClient();
  const api = server(502, 200);
  const readStatus = statuses({ state: "settled", receipt: RECEIPT });
  const response = await payOnce({ client, fetch: api.fetch, readStatus })(URL);
  assert.equal(response.status, 200);
  assert.equal(state.signed, 1);
  assert.deepEqual(api.paidRequests, [HEADER, HEADER]);
});

test("waits while the payment is pending, without signing another", async () => {
  const { client, state } = countingClient();
  const api = server(502, 502, 200);
  const readStatus = statuses({ state: "pending", ledgersLeft: 3 }, { state: "settled", receipt: RECEIPT });
  const response = await payOnce({ client, fetch: api.fetch, readStatus, pollMs: 0 })(URL);
  assert.equal(response.status, 200);
  assert.equal(state.signed, 1);
});

test("signs a new payment only after the first is proven unpaid", async () => {
  const { client, state } = countingClient();
  const api = server(502, 200);
  const response = await payOnce({ client, fetch: api.fetch, readStatus: statuses({ state: "unpaid" }) })(URL);
  assert.equal(response.status, 200);
  assert.equal(state.signed, 2);
});

test("reports paid-but-not-delivered with the receipt, and keeps the payment for the next attempt", async () => {
  const { client, state } = countingClient();
  const journal = memoryJournal();
  const api = server(502, 502, 200);
  const fetchOnce = payOnce({
    client,
    journal,
    fetch: api.fetch,
    readStatus: statuses({ state: "settled", receipt: RECEIPT }),
  });

  await assert.rejects(fetchOnce(URL), (error: PaidNotDeliveredError) => error.receipt?.txHash === RECEIPT.txHash);
  assert.ok(await journal.get(`GET ${URL}`), "the settled payment stays in the journal");

  const response = await fetchOnce(URL);
  assert.equal(response.status, 200);
  assert.equal(state.signed, 1, "the retry redeemed the first payment");
});

test("stops when it cannot tell whether the payment settled", async () => {
  const { client } = countingClient();
  const api = server(502);
  const readStatus = statuses({ state: "unknown", reason: "history gone" });
  await assert.rejects(payOnce({ client, fetch: api.fetch, readStatus })(URL), /history gone/);
});

test("passes free responses through untouched", async () => {
  const { client, state } = countingClient();
  const fetch = (async () => new Response("free", { status: 200 })) as typeof globalThis.fetch;
  const response = await payOnce({ client, fetch })(URL);
  assert.equal(await response.text(), "free");
  assert.equal(state.signed, 0);
});

test("treats different request bodies to one URL as different purchases", async () => {
  const { client, state } = countingClient();
  const journal = memoryJournal();
  const api = server(502, 502);
  const fetchOnce = payOnce({ client, journal, fetch: api.fetch, readStatus: statuses({ state: "settled", receipt: RECEIPT }) });
  await assert.rejects(fetchOnce(URL, { method: "POST", body: "a" }));
  assert.equal(await journal.get(`POST ${URL}`), undefined);
  await fetchOnce(URL, { method: "POST", body: "b" });
  assert.equal(state.signed, 2, "the second body is a new purchase, not a redemption of the first");
});

test("sends a proof signed by the payer with every paid request", async () => {
  const { client } = countingClient();
  const proofs: (string | null)[] = [];
  const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (!headers.has("payment-signature")) return paymentRequired();
    proofs.push(headers.get(PROOF_HEADER));
    return new Response("report");
  }) as typeof globalThis.fetch;
  await payOnce({ client, fetch, proveWith: keypairSigner(PAYER.secret()) })(`${URL}?day=1`);
  assert.equal(proofs.length, 1);
  assert.equal(verifyProof(proofs[0] ?? undefined, AUTHORIZATION, { method: "GET", path: "/report?day=1" }), true);
});
