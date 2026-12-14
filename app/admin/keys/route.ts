import { toInr, toMicroInr } from "@/lib/cost";
import { bearerToken, errorResponse, isAdmin } from "@/lib/http";
import { createKey } from "@/lib/keys";
import { getDb } from "@/lib/mongodb";
import { createUsageIndex } from "@/lib/usage";

const MAX_LIMIT_INR = 100_000;

export async function POST(request: Request) {
  if (!isAdmin(bearerToken(request))) {
    return errorResponse(401, "Invalid admin token");
  }

  const body = await request.json().catch(() => undefined);
  const name = body?.name;
  const limitInr = body?.limitInr;
  if (typeof name !== "string" || name.trim() === "" || name.length > 100) {
    return errorResponse(400, "name must be 1 to 100 characters");
  }
  if (
    typeof limitInr !== "number" ||
    !(limitInr > 0 && limitInr <= MAX_LIMIT_INR)
  ) {
    return errorResponse(
      400,
      `limitInr must be a number above 0 and up to ${MAX_LIMIT_INR}`,
    );
  }

  try {
    const db = await getDb();
    await createUsageIndex(db);
    const limit = toMicroInr(limitInr);
    const { id, key } = await createKey(db, name.trim(), limit);
    // The only time the key is ever shown.
    return Response.json(
      { id, name: name.trim(), limitInr: toInr(limit), key },
      { status: 201 },
    );
  } catch (error) {
    console.error("Creating a key failed:", error);
    return errorResponse(503, "Gateway database is unavailable");
  }
}
