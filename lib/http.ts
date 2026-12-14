import { createHash, timingSafeEqual } from "node:crypto";

export const errorResponse = (status: number, message: string) =>
  Response.json({ error: { message } }, { status });

export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  return header.match(/^Bearer (\S+)$/i)?.[1] ?? null;
}

export function isAdmin(token: string | null): boolean {
  const expected = process.env.ADMIN_TOKEN;
  if (!token || !expected) return false;
  // Hash first: timingSafeEqual needs equal lengths.
  const hash = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(hash(token), hash(expected));
}
