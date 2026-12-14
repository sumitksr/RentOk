// The driver uses the promises API. Setting this through plain "node:dns" left
// the first connection in a production build on the old DNS server.
import { setServers } from "node:dns/promises";
import { MongoClient, type Db } from "mongodb";

// Covers the DNS lookup for mongodb+srv:// addresses too, which the driver's
// own serverSelectionTimeoutMS does not limit.
const CONNECT_TIMEOUT_MS = 10_000;

// Kept on globalThis so warm serverless invocations and dev hot reloads
// reuse one connection pool instead of opening a new one per request.
const globalForMongo = globalThis as typeof globalThis & {
  mongoClientPromise?: Promise<MongoClient>;
};

async function connect(uri: string): Promise<MongoClient> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("Timed out connecting to MongoDB")),
      CONNECT_TIMEOUT_MS,
    );
  });
  try {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
    return await Promise.race([client.connect(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Connects on first use, so `next build` works without database credentials.
export async function getDb(): Promise<Db> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set");

  // Optional, for machines where Node can't find the system's DNS server and
  // mongodb+srv:// lookups hang. Not needed on Vercel.
  const dnsServer = process.env.MONGODB_DNS_SERVER;
  if (dnsServer) setServers([dnsServer]);

  globalForMongo.mongoClientPromise ??= connect(uri).catch((error) => {
    // Don't cache a failed connection: let the next request retry.
    globalForMongo.mongoClientPromise = undefined;
    throw error;
  });

  const client = await globalForMongo.mongoClientPromise;
  return client.db(process.env.MONGODB_DB ?? "llm_gateway");
}
