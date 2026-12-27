import { Asset, Networks } from "@stellar/stellar-sdk";

export const NETWORK = "stellar:testnet";

/** Test XLM through its Stellar Asset Contract, so the demo needs no trustlines. */
export const ASSET = Asset.native().contractId(Networks.TESTNET);

/** 0.1 XLM, in stroops. */
export const PRICE = 1_000_000n;
