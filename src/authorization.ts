import { Address, scValToNative, Transaction, xdr } from "@stellar/stellar-sdk";
import { decodePaymentSignatureHeader } from "@x402/core/http";
import type { PaymentPayload } from "@x402/core/types";
import { isStellarNetwork, networkPassphrase, type StellarNetwork } from "./chain.ts";

/**
 * What a payer signed when they made an x402 payment on Stellar: a single
 * SEP-41 `transfer`, valid until `expirationLedger`, usable exactly once
 * because the ledger records `(payer, nonce)` when it is spent.
 */
export interface PaymentAuthorization {
  network: StellarNetwork;
  payer: string;
  payee: string;
  asset: string;
  amount: bigint;
  nonce: bigint;
  expirationLedger: number;
  /**
   * The most ledgers the signature can have been valid for, when the payment
   * states its timeout. Bounds how far back a settlement has to be searched for.
   */
  validityLedgers?: number;
}

/** Thrown when a transaction is not a single delegated SEP-41 transfer. */
export class NotAPaymentError extends Error {}

/** Stable identifier of one authorization; two payments never share it. */
export function paymentId(authorization: PaymentAuthorization): string {
  return `${authorization.network}:${authorization.payer}:${authorization.nonce}`;
}

/** Reads the value of a PAYMENT-SIGNATURE header. */
export function authorizationFromHeader(header: string): PaymentAuthorization {
  return authorizationFromPayload(decodePaymentSignatureHeader(header));
}

export function authorizationFromPayload(payload: PaymentPayload): PaymentAuthorization {
  const network = payload.accepted?.network;
  if (!isStellarNetwork(network)) {
    throw new Error(`Not a Stellar payment: network is ${String(network)}`);
  }
  const transactionXdr = payload.payload?.transaction;
  if (typeof transactionXdr !== "string") {
    throw new Error("Payment payload has no Stellar transaction");
  }
  const transaction = new Transaction(transactionXdr, networkPassphrase(network));
  const timeoutSeconds = payload.accepted?.maxTimeoutSeconds;
  return {
    ...authorizationFromTransaction(transaction, network),
    // Ledgers close no faster than one a second, so the timeout in seconds is a safe bound in ledgers.
    ...(typeof timeoutSeconds === "number" ? { validityLedgers: Math.ceil(timeoutSeconds) } : {}),
  };
}

/**
 * Extracts the payer's authorization from a transaction that makes exactly one
 * SEP-41 transfer. Works the same for a signed payload that has not been
 * submitted and for a transaction read back from the ledger.
 */
export function authorizationFromTransaction(
  transaction: Transaction,
  network: StellarNetwork,
): PaymentAuthorization {
  const [operation, ...others] = transaction.operations;
  if (!operation || others.length > 0 || operation.type !== "invokeHostFunction") {
    throw new NotAPaymentError("Expected a transaction with one contract invocation");
  }
  if (operation.func.type !== "hostFunctionTypeInvokeContract") {
    throw new NotAPaymentError("Expected a contract invocation");
  }
  const call = operation.func.invokeContract;
  const [from, to, amount] = call.args;
  if (call.functionName.toString() !== "transfer" || !from || !to || !amount || call.args.length !== 3) {
    throw new NotAPaymentError("Expected a SEP-41 transfer(from, to, amount)");
  }
  const payer = String(scValToNative(from));
  const credentials = (operation.auth ?? [])
    .map((entry) => addressCredentials(entry.credentials))
    .find((candidate) => candidate && Address.fromScAddress(candidate.address).toString() === payer);
  if (!credentials) {
    throw new NotAPaymentError("Transfer is not authorized by a signed entry from the payer");
  }
  return {
    network,
    payer,
    payee: String(scValToNative(to)),
    asset: Address.fromScAddress(call.contractAddress).toString(),
    amount: BigInt(scValToNative(amount)),
    nonce: credentials.nonce,
    expirationLedger: credentials.signatureExpirationLedger,
  };
}

function addressCredentials(
  credentials: xdr.SorobanCredentials,
): xdr.SorobanAddressCredentials | undefined {
  switch (credentials.type) {
    case "sorobanCredentialsAddress":
      return credentials.address;
    case "sorobanCredentialsAddressV2":
      return credentials.addressV2;
    case "sorobanCredentialsAddressWithDelegates":
      return credentials.addressWithDelegates.addressCredentials;
    default:
      return undefined;
  }
}
