import { connection } from "next/server";
import { toInr } from "@/lib/cost";
import { bearerToken, errorResponse, isAdmin } from "@/lib/http";
import { findKey, findKeyById } from "@/lib/keys";
import { getDb } from "@/lib/mongodb";
import { recentUsage } from "@/lib/usage";

// Admin token: GET /usage?key=<key id> for any key.
// Virtual key: GET /usage for its own spend only.
export async function GET(request: Request) {
  await connection();

  const token = bearerToken(request);
  if (!token) return errorResponse(401, "Missing API key or admin token");
  const admin = isAdmin(token);
  const keyId = new URL(request.url).searchParams.get("key");
  if (admin && !keyId) return errorResponse(400, "Add ?key=<key id>");

  try {
    const db = await getDb();
    const key =
      admin && keyId ? await findKeyById(db, keyId) : await findKey(db, token);
    if (!key) {
      return admin
        ? errorResponse(404, "No such key")
        : errorResponse(401, "Invalid API key");
    }
    if (!admin && keyId && keyId !== key._id) {
      return errorResponse(403, "A key can only see its own usage");
    }

    const now = new Date();
    const reserved = key.reservations
      .filter((r) => r.expiresAt > now)
      .reduce((sum, r) => sum + r.amount, 0);
    const requests = await recentUsage(db, key._id);

    return Response.json({
      id: key._id,
      name: key.name,
      limitInr: toInr(key.limit),
      spentInr: toInr(key.spent),
      reservedInr: toInr(reserved),
      recentRequests: requests.map(({ cost, ...log }) => ({
        ...log,
        costInr: toInr(cost),
      })),
    });
  } catch (error) {
    console.error("Reading usage failed:", error);
    return errorResponse(503, "Gateway database is unavailable");
  }
}
