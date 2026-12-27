/**
 * MCP server: lets an agent check its own payments before it retries one.
 * Run with `npm run mcp` (stdio transport).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { authorizationFromHeader } from "./authorization.ts";
import { connect } from "./chain.ts";
import { toJson } from "./format.ts";
import { readReceipt } from "./receipt.ts";
import { getPaymentStatus } from "./status.ts";

const server = new McpServer({ name: "once-x402", version: "0.1.0" });
const text = (value: unknown) => ({ content: [{ type: "text" as const, text: toJson(value) }] });

server.registerTool(
  "payment_status",
  {
    description:
      "Ask the Stellar ledger what happened to an x402 payment you signed. Call this after a paid request " +
      "fails or times out, before paying again. Returns settled (money moved: do not pay again, present the " +
      "same payment to get the resource), pending (still valid: wait, do not pay again), or unpaid (expired " +
      "unused: paying again is safe).",
    inputSchema: {
      payment: z.string().describe("The PAYMENT-SIGNATURE header value that was sent with the request"),
      rpcUrl: z.string().url().optional().describe("Stellar RPC endpoint; defaults to a public one"),
    },
  },
  async ({ payment, rpcUrl }) => {
    const authorization = authorizationFromHeader(payment);
    const status = await getPaymentStatus(connect(authorization.network, rpcUrl), authorization);
    return text({ authorization, status });
  },
);

server.registerTool(
  "payment_receipt",
  {
    description:
      "Decode a settled Stellar payment transaction into a receipt: payer, payee, asset, amount, " +
      "the account that submitted it, ledger and time.",
    inputSchema: {
      txHash: z.string().length(64).describe("Transaction hash, hex"),
      network: z.enum(["stellar:testnet", "stellar:pubnet"]).default("stellar:testnet"),
      rpcUrl: z.string().url().optional(),
    },
  },
  async ({ txHash, network, rpcUrl }) => text(await readReceipt(connect(network, rpcUrl), txHash)),
);

await server.connect(new StdioServerTransport());
