import { Address, xdr } from "@stellar/stellar-sdk";
import type { PaymentAuthorization } from "./authorization.ts";
import type { Chain } from "./chain.ts";

/**
 * The ledger entry Soroban writes when an authorization is spent. Its presence
 * is proof, from the network itself, that this exact signature was used.
 */
export function nonceLedgerKey(payer: string, nonce: bigint): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(payer).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyNonce(new xdr.ScNonceKey({ nonce })),
      durability: xdr.ContractDataDurability.temporary,
    }),
  );
}

export interface NonceReading {
  spent: boolean;
  latestLedger: number;
}

export async function readNonce(chain: Chain, authorization: PaymentAuthorization): Promise<NonceReading> {
  const key = nonceLedgerKey(authorization.payer, authorization.nonce);
  const response = await chain.rpc.getLedgerEntries(key);
  const entry = response.entries[0];
  const live = entry !== undefined && (entry.liveUntilLedgerSeq ?? Infinity) >= response.latestLedger;
  return { spent: live, latestLedger: response.latestLedger };
}
