import type { PaymentAuthorization } from "./authorization.ts";
import { connect, type Chain, type RpcUrls } from "./chain.ts";
import { readNonce } from "./nonce.ts";
import { findReceipt, type Receipt } from "./receipt.ts";

/**
 * The fate of a signed payment, as the ledger records it.
 *
 * - settled: the money moved. Paying again would be paying twice.
 * - pending: not settled yet, but the signature is still valid and may settle.
 * - unpaid:  the signature expired unused. It can never settle; paying again is safe.
 * - unknown: expired, and the RPC no longer holds enough history to tell.
 */
export type PaymentStatus =
  | { state: "settled"; receipt?: Receipt }
  | { state: "pending"; ledgersLeft: number }
  | { state: "unpaid" }
  | { state: "unknown"; reason: string };

export interface Observation {
  nonceSpent: boolean;
  latestLedger: number;
  expirationLedger: number;
  receipt?: Receipt;
  /** Whether the receipt search covered every ledger the payment could be in. */
  searchComplete: boolean;
}

/** Turns what was read from the ledger into a verdict. Pure, so it is easy to test. */
export function classify(observation: Observation): PaymentStatus {
  const { nonceSpent, latestLedger, expirationLedger, receipt, searchComplete } = observation;
  if (receipt || nonceSpent) {
    return receipt ? { state: "settled", receipt } : { state: "settled" };
  }
  if (latestLedger < expirationLedger) {
    return { state: "pending", ledgersLeft: expirationLedger - latestLedger };
  }
  if (searchComplete) {
    return { state: "unpaid" };
  }
  return { state: "unknown", reason: "expired, and the RPC history does not cover its validity window" };
}

/**
 * Asks the ledger what happened to a signed payment. Trusts nothing but the
 * network: no facilitator, no resource server, no indexer.
 */
export async function getPaymentStatus(chain: Chain, authorization: PaymentAuthorization): Promise<PaymentStatus> {
  const nonce = await readNonce(chain, authorization);
  const mayHaveSettled = nonce.spent || nonce.latestLedger >= authorization.expirationLedger;
  const search = mayHaveSettled ? await findReceipt(chain, authorization) : { complete: false };
  return classify({
    nonceSpent: nonce.spent,
    latestLedger: nonce.latestLedger,
    expirationLedger: authorization.expirationLedger,
    receipt: search.receipt,
    searchComplete: search.complete,
  });
}

/** Anything that can say what happened to a payment. The default reads the ledger. */
export type StatusReader = (authorization: PaymentAuthorization) => Promise<PaymentStatus>;

export function ledgerStatusReader(rpcUrls: RpcUrls = {}): StatusReader {
  return (authorization) =>
    getPaymentStatus(connect(authorization.network, rpcUrls[authorization.network]), authorization);
}
