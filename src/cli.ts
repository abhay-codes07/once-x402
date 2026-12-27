import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { authorizationFromHeader } from "./authorization.ts";
import { connect, type StellarNetwork } from "./chain.ts";
import { describeReceipt, describeStatus, toJson } from "./format.ts";
import { readReceipt } from "./receipt.ts";
import { getPaymentStatus } from "./status.ts";

const USAGE = `once: ask the Stellar ledger what happened to an x402 payment

  once status <payment>    Did this signed payment settle, can it still, or is it dead?
                           <payment> is a PAYMENT-SIGNATURE header value, or a file holding one.
  once receipt <tx-hash>   Decode a settled payment: who paid whom, how much, through whom.

Options
  --network <testnet|pubnet>   Network for "receipt" (default: testnet). "status" reads it from the payment.
  --rpc <url>                  Stellar RPC endpoint to use instead of the default.
  --json                       Print JSON.
`;

const NETWORKS: Record<string, StellarNetwork> = {
  testnet: "stellar:testnet",
  pubnet: "stellar:pubnet",
  mainnet: "stellar:pubnet",
};

async function status(payment: string, rpcUrl: string | undefined, json: boolean): Promise<string> {
  const header = existsSync(payment) ? readFileSync(payment, "utf8").trim() : payment;
  const authorization = authorizationFromHeader(header);
  const result = await getPaymentStatus(connect(authorization.network, rpcUrl), authorization);
  return json ? toJson({ authorization, status: result }) : describeStatus(authorization, result);
}

async function receipt(txHash: string, network: string, rpcUrl: string | undefined, json: boolean): Promise<string> {
  const stellarNetwork = NETWORKS[network];
  if (!stellarNetwork) throw new Error(`Unknown network "${network}". Use testnet or pubnet.`);
  const result = await readReceipt(connect(stellarNetwork, rpcUrl), txHash);
  return json ? toJson(result) : describeReceipt(result);
}

async function main(): Promise<string> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      network: { type: "string", default: "testnet" },
      rpc: { type: "string" },
      json: { type: "boolean", default: false },
    },
  });
  const [command, argument] = positionals;
  if (command === "status" && argument) return status(argument, values.rpc, values.json);
  if (command === "receipt" && argument) return receipt(argument, values.network, values.rpc, values.json);
  return USAGE;
}

main().then(console.log, (error: Error) => {
  console.error(`once: ${error.message}`);
  process.exitCode = 1;
});
