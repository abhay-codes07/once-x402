import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileJournal, fileRedemptions, findReceipt, type Chain } from "../src/index.ts";
import { AUTHORIZATION, PAYLOAD } from "./fixtures.ts";

const EXPIRATION = AUTHORIZATION.expirationLedger;

/** The cursor an RPC node returns after scanning every event up to the end of `ledger`. */
const cursorAfter = (ledger: number) => `${(BigInt(ledger) << 32n) | 0xffffffffn}-4294967295`;

interface FakeNode {
  oldestLedger?: number;
  latestLedger?: number;
  /** The newest ledger the node serving events has, when it lags the one serving health. */
  eventsLatestLedger?: number;
  /** How many ledgers one getEvents call scans. */
  ledgersPerCall?: number;
}

/** A ledger with no payments in it, to test when "nothing found" may be called proof. */
function emptyLedger(node: FakeNode = {}) {
  const { oldestLedger = EXPIRATION - 5000, latestLedger = EXPIRATION + 10, ledgersPerCall = 10_000 } = node;
  const requests: { startLedger?: number; cursor?: string }[] = [];
  const rpc = {
    getHealth: async () => ({ oldestLedger, latestLedger }),
    getEvents: async (request: { startLedger?: number; endLedger?: number; cursor?: string }) => {
      requests.push(request);
      const from = request.startLedger ?? Number(BigInt(request.cursor!.split("-")[0]!) >> 32n) + 1;
      const newest = node.eventsLatestLedger ?? latestLedger;
      const through = Math.min(from + ledgersPerCall - 1, EXPIRATION, newest);
      return { events: [], cursor: cursorAfter(through), latestLedger: newest, oldestLedger };
    },
  };
  return { chain: { network: AUTHORIZATION.network, passphrase: "", rpc } as unknown as Chain, requests };
}

test("the search is complete when the whole validity window was read", async () => {
  const { chain, requests } = emptyLedger();
  assert.deepEqual(await findReceipt(chain, AUTHORIZATION), { complete: true });
  assert.equal(requests[0]?.startLedger, EXPIRATION - 720);
});

test("the search is not complete when the events node has not reached the expiration ledger", async () => {
  const { chain } = emptyLedger({ eventsLatestLedger: EXPIRATION - 3 });
  assert.deepEqual(await findReceipt(chain, AUTHORIZATION), { complete: false });
});

test("the search is not complete when history starts after the validity window", async () => {
  const { chain } = emptyLedger({ oldestLedger: EXPIRATION - 100 });
  assert.deepEqual(await findReceipt(chain, AUTHORIZATION), { complete: false });
});

test("a payment with a long timeout is searched for across its whole validity", async () => {
  const { chain, requests } = emptyLedger();
  const longLived = { ...AUTHORIZATION, validityLedgers: 3000 };
  assert.deepEqual(await findReceipt(chain, longLived), { complete: true });
  assert.equal(requests[0]?.startLedger, EXPIRATION - 3000);
});

test("the search keeps paging until it reaches the end of the window", async () => {
  const { chain, requests } = emptyLedger({ ledgersPerCall: 300 });
  assert.deepEqual(await findReceipt(chain, AUTHORIZATION), { complete: true });
  assert.equal(requests.length, 3);
});

test("a journal file that cannot be parsed is an error, not an empty journal", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "once-")), "journal.json");
  const journal = fileJournal(path);
  await journal.put("GET /report", PAYLOAD);
  assert.deepEqual(await journal.get("GET /report"), PAYLOAD);
  writeFileSync(path, '{"GET /report": {"x402Ver');
  await assert.rejects(journal.get("GET /report"));
});

test("a released redemption can be claimed again", async () => {
  const store = fileRedemptions(join(mkdtempSync(join(tmpdir(), "once-")), "redeemed.json"));
  assert.equal(await store.claim("a"), true);
  assert.equal(await store.claim("a"), false);
  await store.release("a");
  assert.equal(await store.claim("a"), true);
});
