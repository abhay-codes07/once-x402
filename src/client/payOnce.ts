import { createHash } from "node:crypto";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import type { PaymentPayload } from "@x402/core/types";
import { authorizationFromPayload } from "../authorization.ts";
import type { RpcUrls } from "../chain.ts";
import { createProof, PROOF_HEADER, type MessageSigner } from "../proof.ts";
import type { Receipt } from "../receipt.ts";
import { ledgerStatusReader, type StatusReader } from "../status.ts";
import { memoryJournal, type PaymentJournal } from "./journal.ts";

export interface PayOnceOptions {
  /** An x402 client with a Stellar scheme registered. */
  client: x402Client;
  /** Where open payments are remembered. Use `fileJournal` to survive restarts. */
  journal?: PaymentJournal;
  /**
   * Signs with the payer's key (see `keypairSigner`). A server running
   * `redeemSettled` only honours a settled payment for whoever can prove they
   * are its payer, so without this a payment that settled cannot be redeemed.
   */
  proveWith?: MessageSigner;
  rpcUrls?: RpcUrls;
  /** How a payment's fate is determined. Defaults to reading the ledger. */
  readStatus?: StatusReader;
  fetch?: typeof fetch;
  /** How long to wait before re-reading a payment that is still pending. */
  pollMs?: number;
  /** Most payments this client will sign for one call, however many expire unused. */
  maxSignatures?: number;
  log?: (message: string) => void;
}

/** The ledger shows the payment settled, but the server still refuses to deliver. */
export class PaidNotDeliveredError extends Error {
  constructor(
    readonly response: Response,
    readonly receipt?: Receipt,
  ) {
    super(`Payment settled${receipt ? ` in ${receipt.txHash}` : ""} but the server answered ${response.status}`);
  }
}

/**
 * A `fetch` that pays x402 endpoints at most once per request.
 *
 * The rule it enforces: never sign a second payment while an earlier one for
 * the same request could still take money. After any failure it asks the
 * ledger what happened to the first signature and acts on the answer:
 *
 *   settled -> the money moved; present the same proof again to get the resource
 *   pending -> the signature is still live; wait, do not sign another
 *   unpaid  -> the signature expired unused; only now is a new payment safe
 */
export function payOnce(options: PayOnceOptions) {
  const {
    client,
    journal = memoryJournal(),
    proveWith,
    readStatus = ledgerStatusReader(options.rpcUrls),
    fetch: send = fetch,
    pollMs = 5000,
    maxSignatures = 2,
    log = () => {},
  } = options;
  const http = new x402HTTPClient(client);

  async function sendWithPayment(url: string, init: RequestInit | undefined, payload: PaymentPayload) {
    const headers = { ...headersOf(init), ...http.encodePaymentSignatureHeader(payload) };
    if (proveWith) {
      const { pathname, search } = new URL(url);
      const request = { method: init?.method ?? "GET", path: pathname + search };
      headers[PROOF_HEADER] = await createProof(proveWith, authorizationFromPayload(payload), request);
    }
    return send(url, { ...init, headers });
  }

  /** Sees one signed payment through. Returns nothing only when it is proven unpaid. */
  async function resolve(url: string, init: RequestInit | undefined, payload: PaymentPayload) {
    for (;;) {
      const response = await sendWithPayment(url, init, payload).catch(() => undefined);
      if (response?.ok) return response;
      log(`request failed (${response?.status ?? "no response"}); asking the ledger what happened to the payment`);

      const status = await readStatus(authorizationFromPayload(payload));
      if (status.state === "unpaid") {
        log("ledger: signature expired unused, a new payment is safe");
        return undefined;
      }
      if (status.state === "settled") {
        log(`ledger: already settled${status.receipt ? ` in ${status.receipt.txHash}` : ""}; redeeming it instead of paying again`);
        const redeemed = await sendWithPayment(url, init, payload);
        if (redeemed.ok) return redeemed;
        throw new PaidNotDeliveredError(redeemed, status.receipt);
      }
      if (status.state === "unknown") {
        throw new Error(`Cannot tell whether the payment settled: ${status.reason}`);
      }
      log(`ledger: still pending, ${status.ledgersLeft} ledgers until it expires; waiting`);
      await sleep(pollMs);
    }
  }

  return async function fetchPayingOnce(url: string, init?: RequestInit): Promise<Response> {
    const key = requestKey(url, init);
    for (let signatures = 0; ; ) {
      let payload = await journal.get(key);
      if (!payload) {
        if (signatures === maxSignatures) {
          throw new Error(`The request failed ${maxSignatures} times. Every payment expired unused, so nothing was charged.`);
        }
        const offer = await send(url, init);
        if (offer.status !== 402) return offer;
        const body = await offer.json().catch(() => undefined);
        const required = http.getPaymentRequiredResponse((name) => offer.headers.get(name), body);
        payload = await client.createPaymentPayload(required);
        await journal.put(key, payload);
        signatures++;
        log("signed a payment and recorded it in the journal");
      }
      const response = await resolve(url, init, payload);
      await journal.remove(key);
      if (response) return response;
    }
  };
}

/** Identifies what is being bought: the method, the URL and, when there is a text body, its hash. */
function requestKey(url: string, init: RequestInit | undefined): string {
  const method = init?.method ?? "GET";
  if (typeof init?.body !== "string") return `${method} ${url}`;
  return `${method} ${url} ${createHash("sha256").update(init.body).digest("hex")}`;
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
  return Object.fromEntries(new Headers(init?.headers).entries());
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
