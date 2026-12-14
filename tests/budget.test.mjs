import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { MongoClient } from "mongodb";
import { createKey, findKey, findKeyById, reserveBudget, settleBudget } from "../lib/keys.ts";

// Needs a real MongoDB, because atomicity is what is being tested. Uses its own
// variable and a throwaway database, so it can never touch real data.
const uri = process.env.TEST_MONGODB_URI;
const options = { skip: uri ? false : "TEST_MONGODB_URI is not set" };
let client, db;

before(async () => {
  if (!uri) return;
  client = await new MongoClient(uri).connect();
  db = client.db(`gateway_test_${Date.now()}`);
});
after(async () => {
  await db?.dropDatabase();
  await client?.close();
});

test("a key is found by its value, which is never stored", options, async () => {
  const { id, key } = await createKey(db, "a", 100);
  const stored = await findKey(db, key);
  assert.equal(stored._id, id);
  assert.ok(!JSON.stringify(stored).includes(key));
  assert.equal(await findKey(db, "gw_wrong"), null);
});

test("50 simultaneous requests cannot overspend", options, async () => {
  const { id } = await createKey(db, "b", 100);
  const results = await Promise.all(
    Array.from({ length: 50 }, () => reserveBudget(db, id, 30)),
  );
  assert.equal(results.filter(Boolean).length, 3);
});

test("settling charges the actual cost and frees the rest", options, async () => {
  const { id } = await createKey(db, "c", 100);
  const reservation = await reserveBudget(db, id, 100);
  assert.equal(await reserveBudget(db, id, 1), null);
  await settleBudget(db, id, reservation, 10);
  const key = await findKeyById(db, id);
  assert.equal(key.spent, 10);
  assert.deepEqual(key.reservations, []);
  assert.ok(await reserveBudget(db, id, 90));
  assert.equal(await reserveBudget(db, id, 1), null);
});

test("a reservation left by a crash expires", options, async () => {
  const { id } = await createKey(db, "d", 100);
  await reserveBudget(db, id, 100);
  await db.collection("keys").updateOne(
    { _id: id },
    { $set: { "reservations.0.expiresAt": new Date(Date.now() - 1000) } },
  );
  assert.ok(await reserveBudget(db, id, 100));
  assert.equal((await findKeyById(db, id)).reservations.length, 1);
});
