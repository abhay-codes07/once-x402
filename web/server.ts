/**
 * The web console: watch the double payment happen live on testnet, then
 * inspect any payment. Run with `npm run web` and open http://localhost:4040.
 */
import { fileURLToPath } from "node:url";
import express, { type Response } from "express";
import { authorizationFromHeader, connect, explorerTxUrl, getPaymentStatus, readReceipt } from "../src/index.ts";
import { toJson } from "../src/format.ts";
import { runScenario, type AgentKind } from "../demo/scenario.ts";
import { NETWORK } from "../demo/settings.ts";
import { signUnsentPayment } from "../demo/unsent.ts";

const PORT = Number(process.env.PORT ?? 4040);
const SCENARIO_PORTS: Record<AgentKind, number> = { stock: 4021, once: 4031 };
const NETWORKS = { testnet: "stellar:testnet", pubnet: "stellar:pubnet" } as const;

const app = express();
app.use(express.json({ limit: "64kb" }));
app.use(express.static(fileURLToPath(new URL("./public", import.meta.url))));

/** Sends JSON that may contain bigints. */
const send = (response: Response, value: unknown, status = 200) =>
  response.status(status).type("json").send(toJson(value));

const fail = (response: Response) => (error: unknown) =>
  send(response, { error: error instanceof Error ? error.message : String(error) }, 400);

let demoRunning = false;

/** Runs both scenarios side by side and streams what happens as server-sent events. */
app.get("/api/demo", async (_request, response) => {
  if (demoRunning) {
    send(response, { error: "A run is already in progress" }, 409);
    return;
  }
  demoRunning = true;
  response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  const push = (event: object) => response.write(`data: ${toJson(event).replace(/\n\s*/g, " ")}\n\n`);

  const lane = async (kind: AgentKind) => {
    try {
      const outcome = await runScenario(kind, SCENARIO_PORTS[kind], (event) => push({ lane: kind, ...event }));
      const payments = outcome.payments.map((txHash) => ({ txHash, url: explorerTxUrl(NETWORK, txHash) }));
      push({ lane: kind, result: { ...outcome, payments } });
    } catch (error) {
      push({ lane: kind, error: error instanceof Error ? error.message : String(error) });
    }
  };
  await Promise.all([lane("stock"), lane("once")]);
  demoRunning = false;
  push({ done: true });
  response.end();
});

/** The verdict for a signed payment, given its PAYMENT-SIGNATURE header value. */
app.post("/api/status", (request, response) => {
  Promise.resolve()
    .then(async () => {
      const authorization = authorizationFromHeader(String(request.body?.payment ?? "").trim());
      const status = await getPaymentStatus(connect(authorization.network), authorization);
      send(response, { authorization, status });
    })
    .catch(fail(response));
});

/** The receipt for a settled payment, given its transaction hash. */
app.get("/api/receipt/:network/:txHash", (request, response) => {
  const network = NETWORKS[request.params.network as keyof typeof NETWORKS];
  if (!network) {
    send(response, { error: "Network must be testnet or pubnet" }, 400);
    return;
  }
  readReceipt(connect(network), request.params.txHash).then((receipt) => send(response, receipt), fail(response));
});

/** Signs a real testnet payment that is never sent, to watch it go from pending to unpaid. */
app.post("/api/unsent", (_request, response) => {
  signUnsentPayment().then((payment) => send(response, { payment }), fail(response));
});

app.listen(PORT, () => console.log(`once web console: http://localhost:${PORT}`));
