import type { Server } from "node:http";
import express, { type Request } from "express";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { ExactStellarScheme } from "@x402/stellar/exact/server";
import { redeemSettled, type PaymentTerms } from "../src/index.ts";
import { ASSET, NETWORK, PRICE } from "./settings.ts";

export interface PaidApiOptions {
  port: number;
  facilitatorUrl: string;
  /** How long the API waits for its facilitator before giving up. The x402 default is 90 seconds. */
  facilitatorTimeoutMs?: number;
  payTo: string;
  /** Wrap the stock x402 middleware with `redeemSettled`. */
  redeem: boolean;
}

/** An API that sells one resource, `GET /report`, through the stock x402 Express middleware. */
export function startPaidApi(options: PaidApiOptions): Server {
  const resourceServer = new x402ResourceServer(
    new HTTPFacilitatorClient({ url: options.facilitatorUrl, timeoutMs: options.facilitatorTimeoutMs }),
  ).register(NETWORK, new ExactStellarScheme());

  const charge = paymentMiddleware(
    {
      "GET /report": {
        accepts: [
          {
            scheme: "exact",
            network: NETWORK,
            payTo: options.payTo,
            price: { amount: PRICE.toString(), asset: ASSET },
            maxTimeoutSeconds: 60,
          },
        ],
        description: "A market report",
      },
    },
    resourceServer,
  );

  const price: PaymentTerms = { network: NETWORK, payTo: options.payTo, asset: ASSET, amount: PRICE };
  const terms = (request: Request) => (request.path === "/report" ? price : undefined);

  const app = express();
  app.use(options.redeem ? redeemSettled({ terms }, charge) : charge);
  app.get("/report", (_request, response) => {
    response.json({ report: "XLM closed higher on record agent-payment volume." });
  });
  return app.listen(options.port);
}
