import { FeeBumpTransaction, nativeToScVal, rpc, TransactionBuilder } from "@stellar/stellar-sdk";
import { authorizationFromTransaction, NotAPaymentError, type PaymentAuthorization } from "./authorization.ts";
import { explorerTxUrl, type Chain } from "./chain.ts";

/** A settled payment: the authorization plus where it landed on the ledger. */
export interface Receipt extends PaymentAuthorization {
  txHash: string;
  ledger: number;
  closedAt: string;
  /** Account that submitted the transaction (the facilitator, for x402). */
  submitter: string;
  /** Account that paid the network fee, when the transaction was fee-bumped. */
  feeSource?: string;
  explorerUrl: string;
}

/**
 * Decodes a successful on-chain payment. Throws if the transaction is missing,
 * failed (a failed transaction moves no money and spends no nonce), or is not a
 * single delegated SEP-41 transfer.
 */
export async function readReceipt(chain: Chain, txHash: string): Promise<Receipt> {
  const found = await chain.rpc.getTransaction(txHash);
  if (found.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
    throw new Error(`Transaction ${txHash} not found on ${chain.network} (RPC keeps about 7 days)`);
  }
  if (found.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`Transaction ${txHash} failed, so it moved no money`);
  }
  const envelope = TransactionBuilder.fromXdr(found.envelopeXdr.toXDR("base64"), chain.passphrase);
  const inner = envelope instanceof FeeBumpTransaction ? envelope.innerTransaction : envelope;
  return {
    ...authorizationFromTransaction(inner, chain.network),
    txHash,
    ledger: found.ledger,
    closedAt: new Date(found.createdAt * 1000).toISOString(),
    submitter: inner.source,
    ...(envelope instanceof FeeBumpTransaction ? { feeSource: envelope.feeSource } : {}),
    explorerUrl: explorerTxUrl(chain.network, txHash),
  };
}

export interface ReceiptSearch {
  receipt?: Receipt;
  /** True when every ledger in which the authorization could settle was searched. */
  complete: boolean;
}

/** How far before the expiration ledger an authorization may have been signed. */
export const DEFAULT_VALIDITY_LEDGERS = 720;
const MAX_EVENTS = 1000;

/**
 * Finds the transaction that spent an authorization by scanning the token's
 * transfer events from payer to payee, then matching the nonce inside each
 * candidate transaction. An authorization cannot settle after its expiration
 * ledger, so the scan is bounded.
 */
export async function findReceipt(
  chain: Chain,
  authorization: PaymentAuthorization,
  validityLedgers = DEFAULT_VALIDITY_LEDGERS,
): Promise<ReceiptSearch> {
  const { latestLedger, oldestLedger } = await chain.rpc.getHealth();
  const lastLedger = Math.min(authorization.expirationLedger, latestLedger);
  const firstLedger = Math.max(authorization.expirationLedger - validityLedgers, oldestLedger);
  if (firstLedger > lastLedger) {
    return { complete: false };
  }
  const page = await chain.rpc.getEvents({
    startLedger: firstLedger,
    endLedger: lastLedger + 1,
    filters: [{ type: "contract", contractIds: [authorization.asset], topics: [transferTopics(authorization)] }],
    limit: MAX_EVENTS,
  });
  for (const txHash of new Set(page.events.map((event) => event.txHash))) {
    const receipt = await readReceipt(chain, txHash).catch(ignoreOtherTransfers);
    if (receipt && receipt.payer === authorization.payer && receipt.nonce === authorization.nonce) {
      return { receipt, complete: true };
    }
  }
  const sawWholeWindow =
    authorization.expirationLedger - validityLedgers >= oldestLedger &&
    latestLedger >= authorization.expirationLedger &&
    page.events.length < MAX_EVENTS;
  return { complete: sawWholeWindow };
}

/** Other transfers between the same two accounts are expected; RPC failures are not. */
function ignoreOtherTransfers(error: unknown): undefined {
  if (error instanceof NotAPaymentError) return undefined;
  throw error;
}

function transferTopics(authorization: PaymentAuthorization): string[] {
  return [
    nativeToScVal("transfer", { type: "symbol" }).toXDR("base64"),
    nativeToScVal(authorization.payer, { type: "address" }).toXDR("base64"),
    nativeToScVal(authorization.payee, { type: "address" }).toXDR("base64"),
    "**",
  ];
}
