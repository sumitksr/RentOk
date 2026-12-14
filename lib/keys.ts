import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Db } from "mongodb";

type Reservation = { id: string; amount: number; expiresAt: Date };

// All amounts are micro-rupees.
export type VirtualKey = {
  _id: string; // Public id, safe to show and log.
  name: string;
  keyHash: string; // The key itself is never stored.
  limit: number;
  spent: number;
  reservations: Reservation[];
  createdAt: Date;
};

// Longer than the chat route's maxDuration, so a running request keeps its
// reservation, but one left behind by a crash frees itself.
const RESERVATION_SECONDS = 120;

const keysCollection = (db: Db) => db.collection<VirtualKey>("keys");

// A fast hash is fine here: keys are 256 random bits, not guessable passwords.
const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

export async function createKey(db: Db, name: string, limit: number) {
  const keys = keysCollection(db);
  await keys.createIndex({ keyHash: 1 }, { unique: true });

  const key = `gw_${randomBytes(32).toString("base64url")}`;
  const id = `key_${randomBytes(8).toString("hex")}`;
  await keys.insertOne({
    _id: id,
    name,
    keyHash: hashKey(key),
    limit,
    spent: 0,
    reservations: [],
    createdAt: new Date(),
  });
  return { id, key };
}

export const findKey = (db: Db, key: string) =>
  keysCollection(db).findOne({ keyHash: hashKey(key) });

export const findKeyById = (db: Db, id: string) =>
  keysCollection(db).findOne({ _id: id });

// Holds `amount` against the budget, or returns null if it doesn't fit.
// The check and the write are one atomic operation on one document, so
// simultaneous requests cannot both take the last of the budget.
export async function reserveBudget(
  db: Db,
  keyId: string,
  amount: number,
): Promise<string | null> {
  const id = randomUUID();
  const active = {
    $filter: {
      input: "$reservations",
      as: "r",
      cond: { $gt: ["$$r.expiresAt", "$$NOW"] },
    },
  };
  const reserved = {
    $sum: { $map: { input: active, as: "r", in: "$$r.amount" } },
  };
  const expiresAt = {
    $dateAdd: { startDate: "$$NOW", unit: "second", amount: RESERVATION_SECONDS },
  };

  const updated = await keysCollection(db).updateOne(
    {
      _id: keyId,
      $expr: { $lte: [{ $add: ["$spent", reserved, amount] }, "$limit"] },
    },
    // Rewriting the list also drops expired reservations.
    [
      {
        $set: {
          reservations: { $concatArrays: [active, [{ id, amount, expiresAt }]] },
        },
      },
    ],
  );
  return updated.modifiedCount === 1 ? id : null;
}

// Replaces a reservation with the actual cost (0 if the call failed).
export async function settleBudget(
  db: Db,
  keyId: string,
  reservationId: string,
  cost: number,
) {
  await keysCollection(db).updateOne(
    { _id: keyId },
    { $inc: { spent: cost }, $pull: { reservations: { id: reservationId } } },
  );
}
