import { nativeToScVal } from "@stellar/stellar-sdk";
import { x402Client } from "@x402/core/client";
import { encodePaymentSignatureHeader } from "@x402/core/http";
import type { PaymentPayload } from "@x402/core/types";
import { wrapFetchWithPayment } from "@x402/fetch";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import { connect, memoryJournal, payOnce, REDEEMED_HEADER, type PaymentJournal } from "../src/index.ts";
import { fundedAccount } from "./accounts.ts";
import { behindLossyNetwork, hostedFacilitatorFromEnv, localFacilitator } from "./facilitator.ts";
import { startPaidApi } from "./paidApi.ts";
import { ASSET, NETWORK, PRICE } from "./settings.ts";

export type AgentKind = "stock" | "once";

/** One thing that happened during a scenario, for whoever is watching. */
export interface DemoEvent {
  actor: "setup" | "agent" | "facilitator" | "once";
  text: string;
}

export interface Outcome {
  delivered: boolean;
  /** Hashes of every payer-to-payee transfer the ledger recorded. */
  payments: string[];
  /** The last payment the agent signed, as a PAYMENT-SIGNATURE header value (once agent only). */
  paymentHeader?: string;
}

const chain = connect(NETWORK);

/** An x402 client for a throwaway account that is allowed to pay in test XLM. */
export function testnetClient(secret: string): x402Client {
  return x402Client.fromConfig({
    schemes: [{ network: NETWORK, client: new ExactStellarScheme(createEd25519Signer(secret, NETWORK)) }],
    // The x402 client pays only USDC unless told otherwise.
    spendControls: { allowedAssets: [{ network: NETWORK, asset: ASSET, maxAmountPerPayment: PRICE.toString() }] },
  });
}

/**
 * Starts a fresh payer, payee and paid API on testnet, puts a lossy network in
 * front of the facilitator so its reply to the first settlement is lost, and
 * lets one agent buy a report. The facilitator is the hosted one named in
 * FACILITATOR_URL when that is set, and otherwise a local one. The stock scenario uses unmodified x402 packages on both sides; the
 * once scenario adds `payOnce` to the client and `redeemSettled` to the server.
 */
export async function runScenario(kind: AgentKind, port: number, emit: (event: DemoEvent) => void): Promise<Outcome> {
  emit({ actor: "setup", text: "funding throwaway testnet accounts" });
  const [payer, payee] = await Promise.all([fundedAccount(), fundedAccount()]);
  const settler = hostedFacilitatorFromEnv() ?? localFacilitator((await fundedAccount()).secret());
  emit({ actor: "setup", text: `payments are settled by the ${settler.name}` });
  const { sequence: startLedger } = await chain.rpc.getLatestLedger();
  const facilitator = behindLossyNetwork(settler, {
    port: port + 1,
    lostReplies: 1,
    onLostReply: (txHash) => emit({ actor: "facilitator", text: `settled ${txHash} on-chain, then the reply was lost` }),
  });
  const api = startPaidApi({
    port,
    facilitatorUrl: `http://localhost:${port + 1}`,
    payTo: payee.publicKey(),
    redeem: kind === "once",
  });
  try {
    const client = testnetClient(payer.secret());
    const url = `http://localhost:${port}/report`;
    const signed: { payload?: PaymentPayload } = {};
    const response = kind === "once" ? await onceAgent(client, url, emit, signed) : await stockAgent(client, url, emit);
    const redeemedTx = response.headers.get(REDEEMED_HEADER);
    emit({ actor: "agent", text: `got HTTP ${response.status}${redeemedTx ? `, by redeeming payment ${redeemedTx}` : ""}` });
    return {
      delivered: response.ok,
      payments: await paymentsBetween(payer.publicKey(), payee.publicKey(), startLedger),
      ...(signed.payload ? { paymentHeader: encodePaymentSignatureHeader(signed.payload) } : {}),
    };
  } finally {
    api.close();
    facilitator.close();
  }
}

/** An ordinary agent on the stock x402 client: when a call fails, it tries the call again. */
async function stockAgent(client: x402Client, url: string, emit: (event: DemoEvent) => void): Promise<Response> {
  const fetchWithPayment = wrapFetchWithPayment(fetch, client);
  emit({ actor: "agent", text: "calling the paid API" });
  let response = await fetchWithPayment(url);
  for (let retry = 1; !response.ok && retry <= 2; retry++) {
    emit({ actor: "agent", text: `got HTTP ${response.status}, so it retries the call and signs a new payment` });
    response = await fetchWithPayment(url);
  }
  return response;
}

async function onceAgent(
  client: x402Client,
  url: string,
  emit: (event: DemoEvent) => void,
  signed: { payload?: PaymentPayload },
): Promise<Response> {
  emit({ actor: "agent", text: "calling the paid API" });
  const fetchPayingOnce = payOnce({
    client,
    journal: remembering(signed),
    log: (text) => emit({ actor: "once", text }),
  });
  return fetchPayingOnce(url);
}

/** A journal that also hands the signed payment to the caller, so it can be inspected afterwards. */
function remembering(signed: { payload?: PaymentPayload }): PaymentJournal {
  const journal = memoryJournal();
  return {
    ...journal,
    put: async (key, payload) => {
      signed.payload = payload;
      await journal.put(key, payload);
    },
  };
}

/** Every transfer from payer to payee since `startLedger`, read from the token's events. */
async function paymentsBetween(payer: string, payee: string, startLedger: number): Promise<string[]> {
  const address = (value: string) => nativeToScVal(value, { type: "address" }).toXDR("base64");
  const transfer = nativeToScVal("transfer", { type: "symbol" }).toXDR("base64");
  const { events } = await chain.rpc.getEvents({
    startLedger,
    filters: [{ type: "contract", contractIds: [ASSET], topics: [[transfer, address(payer), address(payee), "**"]] }],
    limit: 100,
  });
  return events.map((event) => event.txHash);
}
