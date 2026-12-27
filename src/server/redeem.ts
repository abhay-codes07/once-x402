import type { Request, RequestHandler } from "express";
import { authorizationFromHeader, paymentId, type PaymentAuthorization } from "../authorization.ts";
import type { RpcUrls, StellarNetwork } from "../chain.ts";
import { DEFAULT_PROOF_MAX_AGE_MS, PROOF_HEADER, verifyProof } from "../proof.ts";
import { ledgerStatusReader, type StatusReader } from "../status.ts";
import { memoryRedemptions, type RedemptionStore } from "./redemptions.ts";

/** What a request costs, in the token's smallest unit. */
export interface PaymentTerms {
  network: StellarNetwork;
  payTo: string;
  asset: string;
  amount: bigint;
}

export interface RedeemOptions {
  /** The price of a request, or undefined when the route is free. */
  terms: (request: Request) => PaymentTerms | undefined;
  store?: RedemptionStore;
  /** How old a payer's proof may be. Defaults to five minutes. */
  proofMaxAgeMs?: number;
  rpcUrls?: RpcUrls;
  /** How a payment's fate is determined. Defaults to reading the ledger. */
  readStatus?: StatusReader;
}

export const REDEEMED_HEADER = "X-Once-Redeemed";

/**
 * Wraps an x402 payment middleware so that a payment which already settled on
 * the ledger is honoured instead of being charged again or rejected.
 *
 * This closes the "paid but not delivered" gap: when the facilitator moves the
 * money but its answer is lost, the client can present the same signed payment
 * again and the server finds the settlement on-chain by itself. Each payment
 * buys one response; a second redemption is refused. Because a settled payment
 * can be copied from the ledger, it is honoured only with a proof signed by
 * its payer's key (`X-Once-Proof`, which `payOnce` sends).
 */
export function redeemSettled(options: RedeemOptions, chargeMiddleware: RequestHandler): RequestHandler {
  const { terms, store = memoryRedemptions(), readStatus = ledgerStatusReader(options.rpcUrls) } = options;
  /** Payments this process is handling right now, so one payment is never served twice at once. */
  const inProgress = new Set<string>();

  return async (request, response, next) => {
    const price = terms(request);
    const authorization = price && readAuthorization(request);
    if (!price || !authorization || !satisfies(authorization, price)) {
      return chargeMiddleware(request, response, next);
    }

    const id = paymentId(authorization);
    if (inProgress.has(id)) {
      response.setHeader("Retry-After", "1");
      response.status(409).json({ error: "payment_in_progress" });
      return;
    }
    inProgress.add(id);
    response.on("close", () => inProgress.delete(id));

    // If the ledger cannot be read, fall through and let the payment middleware decide.
    const status = await readStatus(authorization).catch(() => undefined);
    if (status?.state === "settled" && status.receipt && satisfies(status.receipt, price)) {
      const asked = { method: request.method, path: request.originalUrl };
      if (!verifyProof(request.header(PROOF_HEADER), authorization, asked, options.proofMaxAgeMs ?? DEFAULT_PROOF_MAX_AGE_MS)) {
        response.status(403).json({ error: "payer_proof_required", transaction: status.receipt.txHash });
        return;
      }
      if (!(await store.claim(id))) {
        response.status(409).json({ error: "payment_already_redeemed", transaction: status.receipt.txHash });
        return;
      }
      // A response that failed, or never finished being sent, did not use the payment up.
      response.on("close", () => {
        if (!response.writableFinished || response.statusCode >= 400) void store.release(id);
      });
      response.setHeader(REDEEMED_HEADER, status.receipt.txHash);
      return next();
    }

    // First presentation: charge as usual, and remember the payment once it has bought a response.
    response.on("finish", () => {
      if (response.statusCode < 400) void store.claim(id);
    });
    return chargeMiddleware(request, response, next);
  };
}

function readAuthorization(request: Request): PaymentAuthorization | undefined {
  const header = request.header("payment-signature");
  if (!header) return undefined;
  try {
    return authorizationFromHeader(header);
  } catch {
    return undefined;
  }
}

function satisfies(payment: PaymentAuthorization, price: PaymentTerms): boolean {
  return (
    payment.network === price.network &&
    payment.payee === price.payTo &&
    payment.asset === price.asset &&
    payment.amount === price.amount
  );
}
