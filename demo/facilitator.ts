import type { Server } from "node:http";
import express from "express";
import { x402Facilitator } from "@x402/core/facilitator";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/facilitator";
import { NETWORK } from "./settings.ts";

export interface FacilitatorOptions {
  port: number;
  secret: string;
  /**
   * How many settlements to complete on-chain and then drop the reply for.
   * This reproduces the real failure: the money moves, the caller sees a
   * network error and concludes the payment failed.
   */
  lostReplies: number;
  onLostReply?: (txHash: string) => void;
}

/** A real x402 facilitator (the official Stellar scheme) with an unreliable network in front of it. */
export function startFacilitator(options: FacilitatorOptions): Server {
  const signer = createEd25519Signer(options.secret, NETWORK);
  const facilitator = new x402Facilitator().register(NETWORK, new ExactStellarScheme([signer]));
  let repliesToLose = options.lostReplies;

  const app = express();
  app.use(express.json());
  app.get("/supported", (_request, response) => {
    response.json(facilitator.getSupported());
  });
  app.post("/verify", async (request, response) => {
    response.json(await facilitator.verify(request.body.paymentPayload, request.body.paymentRequirements));
  });
  app.post("/settle", async (request, response) => {
    const result = await facilitator.settle(request.body.paymentPayload, request.body.paymentRequirements);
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
