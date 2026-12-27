import type { PaymentPayload } from "@x402/core/types";
import { readJsonFile, writeJsonFile } from "../files.ts";

/**
 * Remembers every payment that has been signed but not yet resolved, keyed by
 * the request it pays for. Written before the payment is sent, so a crash or a
 * timeout can never leave a signature out in the world that nobody remembers.
 */
export interface PaymentJournal {
  get(key: string): Promise<PaymentPayload | undefined>;
  put(key: string, payload: PaymentPayload): Promise<void>;
  remove(key: string): Promise<void>;
}

export function memoryJournal(): PaymentJournal {
  const open = new Map<string, PaymentPayload>();
  return {
    get: async (key) => open.get(key),
    put: async (key, payload) => void open.set(key, payload),
    remove: async (key) => void open.delete(key),
  };
}

/** A journal in one JSON file, so open payments survive a restart. */
export function fileJournal(path: string): PaymentJournal {
  const read = () => readJsonFile<Record<string, PaymentPayload>>(path, {});
  const write = (open: Record<string, PaymentPayload>) => writeJsonFile(path, open);
  return {
    get: async (key) => read()[key],
    put: async (key, payload) => write({ ...read(), [key]: payload }),
    remove: async (key) => {
      const { [key]: _removed, ...rest } = read();
      write(rest);
    },
  };
}
