import type { Server } from "node:http";
import express from "express";
import { x402Facilitator } from "@x402/core/facilitator";
import type { PaymentPayload, PaymentRequirements, SettleResponse } from "@x402/core/types";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/facilitator";
import { NETWORK } from "./settings.ts";

interface PaymentRequest {
  paymentPayload: PaymentPayload;
  paymentRequirements: PaymentRequirements;
}

/** The three operations every x402 facilitator offers. */
export interface Facilitator {
  name: string;
  supported(): Promise<unknown>;
  verify(request: PaymentRequest): Promise<unknown>;
  settle(request: PaymentRequest): Promise<SettleResponse>;
}

/** The official Stellar facilitator scheme, running in this process with its own funded account. */
export function localFacilitator(secret: string): Facilitator {
  const signer = createEd25519Signer(secret, NETWORK);
  const facilitator = new x402Facilitator().register(NETWORK, new ExactStellarScheme([signer]));
  return {
    name: "local @x402/stellar facilitator",
    supported: async () => facilitator.getSupported(),
    verify: ({ paymentPayload, paymentRequirements }) => facilitator.verify(paymentPayload, paymentRequirements),
    settle: ({ paymentPayload, paymentRequirements }) => facilitator.settle(paymentPayload, paymentRequirements),
  };
}

/** A facilitator hosted elsewhere, such as the OpenZeppelin one at channels.openzeppelin.com. */
export function hostedFacilitator(url: string, apiKey: string): Facilitator {
  const call = async (path: string, body?: PaymentRequest) => {
    const response = await fetch(`${url}${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify({ x402Version: body.paymentPayload.x402Version, ...body }) } : {}),
    });
    if (!response.ok) throw new Error(`Facilitator ${path} answered ${response.status}: ${await response.text()}`);
    return response.json();
  };
  return {
    name: `hosted facilitator at ${new URL(url).host}`,
    supported: () => call("/supported"),
    verify: (request) => call("/verify", request),
    settle: (request) => call("/settle", request) as Promise<SettleResponse>,
  };
}

/** Reads FACILITATOR_URL and FACILITATOR_API_KEY; without them the demo runs its own facilitator. */
export function hostedFacilitatorFromEnv(): Facilitator | undefined {
  const { FACILITATOR_URL: url, FACILITATOR_API_KEY: apiKey } = process.env;
  return url && apiKey ? hostedFacilitator(url, apiKey) : undefined;
}

export interface LossyNetworkOptions {
  port: number;
  /**
   * How many settlements to let through and then drop the reply for. This
   * reproduces the real failure: the money moves, the caller sees a network
   * error and concludes the payment failed.
   */
  lostReplies: number;
  onLostReply?: (txHash: string) => void;
}

/** Puts an unreliable network in front of a facilitator, and serves the result over HTTP. */
export function behindLossyNetwork(facilitator: Facilitator, options: LossyNetworkOptions): Server {
  let repliesToLose = options.lostReplies;

  const app = express();
  app.use(express.json());
  app.get("/supported", async (_request, response) => {
    response.json(await facilitator.supported());
  });
  app.post("/verify", async (request, response) => {
    response.json(await facilitator.verify(request.body));
  });
  app.post("/settle", async (request, response) => {
    const result = await facilitator.settle(request.body);
    if (result.success && repliesToLose > 0) {
      repliesToLose--;
      options.onLostReply?.(result.transaction);
      response.socket?.destroy();
      return;
    }
    response.json(result);
  });
  return app.listen(options.port);
}
