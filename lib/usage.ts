import type { Db } from "mongodb";

// One per request that reached a provider. Prompts and answers are not stored.
export type UsageLog = {
  keyId: string;
  status: "ok" | "error";
  provider: string | null; // null when every provider failed.
  model: string | null;
  tokensIn: number;
  tokensOut: number;
  cost: number; // Micro-rupees.
  latencyMs: number;
  createdAt: Date;
};

const usageCollection = (db: Db) => db.collection<UsageLog>("usage_logs");

export const createUsageIndex = (db: Db) =>
  usageCollection(db).createIndex({ keyId: 1, createdAt: -1 });

export const logUsage = (db: Db, log: UsageLog) =>
  usageCollection(db).insertOne(log);

export const recentUsage = (db: Db, keyId: string) =>
  usageCollection(db)
    .find({ keyId }, { projection: { _id: 0, keyId: 0 } })
    .sort({ createdAt: -1 })
    .limit(20)
    .toArray();
