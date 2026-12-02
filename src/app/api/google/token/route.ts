import { NextResponse, type NextRequest } from "next/server";
import {
  GOOGLE_TOKEN_URL,
  NO_STORE,
  REFRESH_COOKIE,
  cookieOptions,
  connectedFeatures,
  getGoogleConfig,
  isSameOrigin,
  readCredential,
} from "@/lib/server/google-oauth";

// Trades the stored refresh token for a short-lived access token. The browser
// then talks to Google directly, so workout data never passes through this
// server. Also reports which features (drive, health) the token covers.
export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const config = getGoogleConfig();
  if (!config) {
    return NextResponse.json(
      { error: "not_configured" },
      { status: 401, headers: NO_STORE }
    );
  }

  const credential = readCredential(request, config);
  if (!credential) {
    return NextResponse.json(
      { error: "not_connected" },
      { status: 401, headers: NO_STORE }
    );
  }

  let tokenResponse: Response;
  try {
    tokenResponse = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: credential.refreshToken,
        client_id: config.clientId,
        client_secret: config.clientSecret,
      }),
      cache: "no-store",
    });
  } catch {
    return NextResponse.json(
      { error: "google_unreachable" },
      { status: 502, headers: NO_STORE }
    );
  }

  if (!tokenResponse.ok) {
    const body = await tokenResponse.json().catch(() => ({}));
    // invalid_grant: the user removed the app's access, or the token expired.
    if (body.error === "invalid_grant") {
      const response = NextResponse.json(
        { error: "not_connected" },
        { status: 401, headers: NO_STORE }
      );
      response.cookies.set(REFRESH_COOKIE, "", cookieOptions(0));
      return response;
    }
    return NextResponse.json(
      { error: "token_refresh_failed" },
      { status: 502, headers: NO_STORE }
    );
  }

  const tokens: { access_token: string; expires_in: number } =
    await tokenResponse.json();
  return NextResponse.json(
    {
      accessToken: tokens.access_token,
      expiresIn: tokens.expires_in,
      ...connectedFeatures(credential),
    },
    { headers: NO_STORE }
  );
}
