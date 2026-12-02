import { NextResponse, type NextRequest } from "next/server";
import {
  GOOGLE_REVOKE_URL,
  NO_STORE,
  REFRESH_COOKIE,
  cookieOptions,
  getGoogleConfig,
  isSameOrigin,
  readCredential,
} from "@/lib/server/google-oauth";

// Removes this app's access to the user's Google account (Drive and Health
// together: Google cannot revoke one permission at a time) and forgets the
// token. The backup file stays in Drive and exported workouts stay in Health.
export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const config = getGoogleConfig();
  const refreshToken = config
    ? readCredential(request, config)?.refreshToken
    : null;

  let revoked = false;
  if (refreshToken) {
    try {
      const revokeResponse = await fetch(GOOGLE_REVOKE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: refreshToken }),
        cache: "no-store",
      });
      revoked = revokeResponse.ok;
    } catch {
      // Still forget the token locally; the user can remove access at
      // https://myaccount.google.com/permissions if Google was unreachable.
    }
  }

  const response = NextResponse.json({ ok: true, revoked }, { headers: NO_STORE });
  response.cookies.set(REFRESH_COOKIE, "", cookieOptions(0));
  return response;
}
