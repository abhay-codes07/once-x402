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

/** How far before the expiration ledger an authorization is assumed to have been signed, unless it says otherwise. */
export const DEFAULT_VALIDITY_LEDGERS = 720;
const PAGE_SIZE = 1000;
const MAX_PAGES = 25;

/**
 * Finds the transaction that spent an authorization by scanning the token's
 * events from payer to payee, then matching the nonce inside each candidate
 * transaction. An authorization cannot settle after its expiration ledger, so
 * the scan is bounded.
 *
 * `complete` is the basis of an "unpaid" verdict, so it is only true when
 * every ledger of the validity window was really read: the window is still in
 * the node's history, the node that served the events had reached the
 * expiration ledger, and the scan got to the end of the window.
 */
export async function findReceipt(
  chain: Chain,
  authorization: PaymentAuthorization,
  validityLedgers = DEFAULT_VALIDITY_LEDGERS,
): Promise<ReceiptSearch> {
  const { expirationLedger } = authorization;
  const { latestLedger, oldestLedger } = await chain.rpc.getHealth();
  const windowStart = expirationLedger - Math.max(validityLedgers, authorization.validityLedgers ?? 0);
  const firstLedger = Math.max(windowStart, oldestLedger);
  const lastLedger = Math.min(expirationLedger, latestLedger);
  if (firstLedger > lastLedger) {
    return { complete: false };
  }

  const filters = eventFilters(authorization);
  let request: rpc.Api.GetEventsRequest = { startLedger: firstLedger, endLedger: lastLedger + 1, filters, limit: PAGE_SIZE };
  let reachedEnd = false;
  let historyCoversWindow = windowStart >= oldestLedger && latestLedger >= expirationLedger;

  for (let pages = 0; pages < MAX_PAGES && !reachedEnd; pages++) {
    const page = await chain.rpc.getEvents(request);
    const inWindow = page.events.filter((event) => event.ledger <= lastLedger);
    for (const txHash of new Set(inWindow.map((event) => event.txHash))) {
      const receipt = await readReceipt(chain, txHash).catch(ignoreOtherTransfers);
      if (receipt && receipt.payer === authorization.payer && receipt.nonce === authorization.nonce) {
        return { receipt, complete: true };
      }
    }
    // The node answering this call may be behind, or have less history than, the one that answered getHealth.
    historyCoversWindow &&= page.latestLedger >= expirationLedger && windowStart >= (page.oldestLedger ?? 0);
    const scannedThrough = ledgerOfCursor(page.cursor);
    if (scannedThrough === undefined || page.cursor === request.cursor) break;
    reachedEnd = inWindow.length < page.events.length || (page.events.length < PAGE_SIZE && scannedThrough >= lastLedger);
    request = { cursor: page.cursor, filters, limit: PAGE_SIZE };
  }
  return { complete: reachedEnd && historyCoversWindow };
}

/** An event cursor starts with a number whose upper 32 bits are the ledger it has scanned through. */
function ledgerOfCursor(cursor: string | undefined): number | undefined {
  const position = cursor?.split("-")[0];
  return position && /^\d+$/.test(position) ? Number(BigInt(position) >> 32n) : undefined;
}

/** Other transfers between the same two accounts are expected; RPC failures are not. */
function ignoreOtherTransfers(error: unknown): undefined {
  if (error instanceof NotAPaymentError) return undefined;
  throw error;
}

/**
 * A payment shows up as `transfer(payer, payee)`, except that a token contract
 * for a classic asset emits `burn` when the payee is its issuer and `mint`
 * when the payer is.
 */
function eventFilters(authorization: PaymentAuthorization): rpc.Api.EventFilter[] {
  const symbol = (name: string) => nativeToScVal(name, { type: "symbol" }).toXDR("base64");
  const address = (value: string) => nativeToScVal(value, { type: "address" }).toXDR("base64");
  const payer = address(authorization.payer);
  const payee = address(authorization.payee);
  return [
    {
      type: "contract",
      contractIds: [authorization.asset],
      topics: [
        [symbol("transfer"), payer, payee, "**"],
        [symbol("burn"), payer, "**"],
        [symbol("mint"), payee, "**"],
      ],
    },
  ];
}
