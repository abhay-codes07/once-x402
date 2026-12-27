import { Networks, rpc } from "@stellar/stellar-sdk";

export type StellarNetwork = "stellar:testnet" | "stellar:pubnet";

interface NetworkInfo {
  passphrase: string;
  rpcUrl: string;
  explorerUrl: string;
}

const NETWORKS: Record<StellarNetwork, NetworkInfo> = {
  "stellar:testnet": {
    passphrase: Networks.TESTNET,
    rpcUrl: "https://soroban-testnet.stellar.org",
    explorerUrl: "https://stellar.expert/explorer/testnet",
  },
  "stellar:pubnet": {
    passphrase: Networks.PUBLIC,
    rpcUrl: "https://mainnet.sorobanrpc.com",
    explorerUrl: "https://stellar.expert/explorer/public",
  },
};

/** One Stellar network and the RPC server used to read it. */
export interface Chain {
  network: StellarNetwork;
  passphrase: string;
  rpc: rpc.Server;
}

export type RpcUrls = Partial<Record<StellarNetwork, string>>;

export function isStellarNetwork(value: unknown): value is StellarNetwork {
  return typeof value === "string" && value in NETWORKS;
}

export function networkPassphrase(network: StellarNetwork): string {
  return NETWORKS[network].passphrase;
}

export function connect(network: StellarNetwork, rpcUrl?: string): Chain {
  const info = NETWORKS[network];
  const url = rpcUrl ?? info.rpcUrl;
  return {
    network,
    passphrase: info.passphrase,
    rpc: new rpc.Server(url, { allowHttp: url.startsWith("http://") }),
  };
}

export function explorerTxUrl(network: StellarNetwork, txHash: string): string {
  return `${NETWORKS[network].explorerUrl}/tx/${txHash}`;
}
