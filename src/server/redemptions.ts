import { readJsonFile, writeJsonFile } from "../files.ts";

/** Records which payments have already bought a response, so none buys two. */
export interface RedemptionStore {
  /** Marks a payment as used. Resolves false if it was used before. */
  claim(paymentId: string): Promise<boolean>;
  /** Undoes a claim whose response was never delivered, so the payer can try again. */
  release(paymentId: string): Promise<void>;
}

/** Redemptions kept in memory. They are forgotten on restart; use `fileRedemptions` or a shared store in production. */
export function memoryRedemptions(): RedemptionStore {
  const used = new Set<string>();
  return {
    claim: async (paymentId) => {
      if (used.has(paymentId)) return false;
      used.add(paymentId);
      return true;
    },
    release: async (paymentId) => void used.delete(paymentId),
  };
}

/** Redemptions in one JSON file, for a single server process that restarts. */
export function fileRedemptions(path: string): RedemptionStore {
  const read = () => readJsonFile<string[]>(path, []);
  return {
    claim: async (paymentId) => {
      const used = read();
      if (used.includes(paymentId)) return false;
      writeJsonFile(path, [...used, paymentId]);
      return true;
    },
    release: async (paymentId) => writeJsonFile(path, read().filter((used) => used !== paymentId)),
  };
}
