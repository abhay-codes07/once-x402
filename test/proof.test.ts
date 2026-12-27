import assert from "node:assert/strict";
import { test } from "node:test";
import { createProof, keypairSigner, verifyProof } from "../src/index.ts";
import { AUTHORIZATION, PAYER } from "./fixtures.ts";

const REQUEST = { method: "GET", path: "/report" };
const sign = keypairSigner(PAYER.secret());

test("a proof signed by the payer verifies for the request it names", async () => {
  const proof = await createProof(sign, AUTHORIZATION, REQUEST);
  assert.equal(verifyProof(proof, AUTHORIZATION, REQUEST), true);
});

test("a proof does not carry over to another route or another payment", async () => {
  const proof = await createProof(sign, AUTHORIZATION, REQUEST);
  assert.equal(verifyProof(proof, AUTHORIZATION, { method: "GET", path: "/other" }), false);
  assert.equal(verifyProof(proof, { ...AUTHORIZATION, nonce: AUTHORIZATION.nonce + 1n }, REQUEST), false);
});

test("an old proof is refused", async () => {
  const hourAgo = new Date(Date.now() - 3_600_000);
  const proof = await createProof(sign, AUTHORIZATION, REQUEST, hourAgo);
  assert.equal(verifyProof(proof, AUTHORIZATION, REQUEST), false);
});

test("a missing or malformed proof is refused", () => {
  assert.equal(verifyProof(undefined, AUTHORIZATION, REQUEST), false);
  assert.equal(verifyProof("not a proof", AUTHORIZATION, REQUEST), false);
  assert.equal(verifyProof(`${new Date().toISOString()} AAAA`, AUTHORIZATION, REQUEST), false);
});
