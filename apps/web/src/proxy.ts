import { randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";

export function proxy(request: NextRequest) {
  const nonce = randomBytes(16).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const policy = [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join("; ");
  // Preview only: ?theme=<id> is kept in a cookie, so it follows the visitor between pages.
  const theme =
    process.env.THRIFTTO_PREVIEW === "1"
      ? request.nextUrl.searchParams.get("theme")
      : null;
  if (theme !== null) request.cookies.set("theme", theme);
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()",
  );
  if (theme !== null)
    response.cookies.set("theme", theme, { httpOnly: true, sameSite: "lax" });
  return response;
}

export const config = { matcher: ["/((?!_next/static/|_next/image).*)"] };
