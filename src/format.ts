import type { PaymentAuthorization } from "./authorization.ts";
import type { Receipt } from "./receipt.ts";
import type { PaymentStatus } from "./status.ts";

/** JSON with bigints written as decimal strings. */
export function toJson(value: unknown): string {
  return JSON.stringify(value, (_key, field) => (typeof field === "bigint" ? field.toString() : field), 2);
}

const VERDICTS: Record<PaymentStatus["state"], string> = {
  settled: "SETTLED  the money moved; do not pay again",
  pending: "PENDING  not settled yet, but the signature can still be used; do not pay again",
  unpaid: "UNPAID   the signature expired unused; it can never settle, paying again is safe",
  unknown: "UNKNOWN  cannot be determined",
};

export function describeStatus(authorization: PaymentAuthorization, status: PaymentStatus): string {
  const lines = [VERDICTS[status.state], ...describeAuthorization(authorization)];
  if (status.state === "pending") lines.push(row("expires in", `${status.ledgersLeft} ledgers`));
  if (status.state === "unknown") lines.push(row("reason", status.reason));
  if (status.state === "settled" && status.receipt) lines.push(...describeSettlement(status.receipt));
  return lines.join("\n");
}

export function describeReceipt(receipt: Receipt): string {
  return [...describeAuthorization(receipt), ...describeSettlement(receipt)].join("\n");
}

function describeAuthorization(authorization: PaymentAuthorization): string[] {
  return [
    row("network", authorization.network),
    row("payer", authorization.payer),
    row("payee", authorization.payee),
    row("amount", `${authorization.amount} units of ${authorization.asset}`),
    row("nonce", `${authorization.nonce} (valid through ledger ${authorization.expirationLedger})`),
  ];
}

function describeSettlement(receipt: Receipt): string[] {
  return [
    row("transaction", receipt.txHash),
    row("ledger", `${receipt.ledger} at ${receipt.closedAt}`),
    row("submitted by", receipt.submitter),
    ...(receipt.feeSource ? [row("fee paid by", receipt.feeSource)] : []),
    row("explorer", receipt.explorerUrl),
  ];
}

function row(label: string, value: string): string {
  return `  ${label.padEnd(13)}${value}`;
}
