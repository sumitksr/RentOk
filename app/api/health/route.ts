import { connection } from "next/server";
import { getDb } from "@/lib/mongodb";

export async function GET() {
  // Run on every request; never prerender this at build time.
  await connection();

  try {
    const db = await getDb();
    await db.command({ ping: 1 });
    return Response.json({ status: "ok", database: "connected" });
  } catch (error) {
    // Log the detail server-side only; it can include the database host.
    console.error("Health check failed:", error);
    return Response.json(
      { status: "error", database: "unavailable" },
      { status: 503 },
    );
  }
}
