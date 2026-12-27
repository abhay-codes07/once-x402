import { Keypair } from "@stellar/stellar-sdk";
import { paymentId, type PaymentAuthorization } from "./authorization.ts";

/**
 * A settled payment is public: anyone can copy its signed authorization from
 * the ledger. So before a server honours one, the presenter proves they hold
 * the payer's key by signing a short message that names the payment, the
 * request and the time. The proof travels in this header.
 */
export const PROOF_HEADER = "X-Once-Proof";
export const DEFAULT_PROOF_MAX_AGE_MS = 5 * 60_000;

/** Signs a message with the payer's key and returns the signature in base64. */
export type MessageSigner = (message: string) => string | Promise<string>;

/** What a proof is tied to, so it cannot be replayed against another route. */
export interface ProvenRequest {
  method: string;
  /** Path and query string, as the server sees them. */
  path: string;
}

/** A signer for an ordinary account, using Stellar's signed-message format (SEP-53). */
export function keypairSigner(secret: string): MessageSigner {
  const keypair = Keypair.fromSecret(secret);
  return (message) => Buffer.from(keypair.signMessage(message)).toString("base64");
}

function proofMessage(authorization: PaymentAuthorization, request: ProvenRequest, issuedAt: string): string {
  return ["once redemption v1", paymentId(authorization), `${request.method.toUpperCase()} ${request.path}`, issuedAt].join("\n");
}

export async function createProof(
  sign: MessageSigner,
  authorization: PaymentAuthorization,
  request: ProvenRequest,
  now = new Date(),
): Promise<string> {
  const issuedAt = now.toISOString();
  return `${issuedAt} ${await sign(proofMessage(authorization, request, issuedAt))}`;
}

/**
 * True when `proof` was signed recently by the payer of `authorization` for
 * this request. Only ordinary accounts can be checked this way; a payer that
 * is a contract has no single key, so its proof never verifies.
 */
export function verifyProof(
  proof: string | undefined,
  authorization: PaymentAuthorization,
  request: ProvenRequest,
  maxAgeMs = DEFAULT_PROOF_MAX_AGE_MS,
  now = new Date(),
): boolean {
  const [issuedAt, signature, ...extra] = (proof ?? "").split(" ");
  if (!issuedAt || !signature || extra.length > 0) return false;
  const age = Math.abs(now.getTime() - Date.parse(issuedAt));
  if (!(age <= maxAgeMs)) return false;
  try {
    const message = proofMessage(authorization, request, issuedAt);
    return Keypair.fromPublicKey(authorization.payer).verifyMessage(message, Buffer.from(signature, "base64"));
  } catch {
    return false;
  }
}
