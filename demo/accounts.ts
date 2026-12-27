import { Keypair } from "@stellar/stellar-sdk";

/** Creates a testnet account and funds it with test XLM from Friendbot. */
export async function fundedAccount(): Promise<Keypair> {
  const keypair = Keypair.random();
  const response = await fetch(`https://friendbot.stellar.org?addr=${keypair.publicKey()}`);
  if (!response.ok) {
    throw new Error(`Friendbot could not fund ${keypair.publicKey()} (${response.status})`);
  }
  return keypair;
}
