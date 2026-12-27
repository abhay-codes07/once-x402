import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Records which payments have already bought a response, so none buys two. */
export interface RedemptionStore {
  /** Marks a payment as used. Resolves false if it was used before. */
  claim(paymentId: string): Promise<boolean>;
}

export function memoryRedemptions(): RedemptionStore {
  const used = new Set<string>();
  return {
    claim: async (paymentId) => {
      if (used.has(paymentId)) return false;
      used.add(paymentId);
      return true;
    },
  };
}

/** Redemptions in one JSON file, for a single server process that restarts. */
export function fileRedemptions(path: string): RedemptionStore {
  const read = (): string[] => {
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch {
      return [];
    }
  };
  return {
    claim: async (paymentId) => {
      const used = read();
      if (used.includes(paymentId)) return false;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify([...used, paymentId]));
      return true;
    },
  };
}
