import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  FEATURE_SCOPES,
  GOOGLE_TOKEN_URL,
  PENDING_COOKIE,
  REFRESH_COOKIE,
  cookieOptions,
  getGoogleConfig,
  isGoogleFeature,
  redirectUri,
  sealCredential,
  unseal,
  type GoogleFeature,
} from "@/lib/server/google-oauth";

const REFRESH_COOKIE_MAX_AGE = 400 * 24 * 60 * 60; // browsers cap cookies at ~400 days

function finish(request: NextRequest, result: string, feature: GoogleFeature) {
  const response = NextResponse.redirect(
    new URL(`/settings?google=${result}&feature=${feature}`, request.url)
  );
  response.cookies.set(PENDING_COOKIE, "", cookieOptions(0));
  return response;
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

// Google redirects here with a one-time code, which is exchanged for tokens.
export async function GET(request: NextRequest) {
  const config = getGoogleConfig();
  if (!config) return finish(request, "not_configured", "drive");

  const pendingJson = unseal(
    request.cookies.get(PENDING_COOKIE)?.value,
    config.clientSecret
  );
  let pending: { state: string; verifier: string; feature: GoogleFeature };
  try {
    pending = JSON.parse(pendingJson ?? "");
    if (!isGoogleFeature(pending.feature)) throw new Error("unknown feature");
  } catch {
    return finish(request, "error", "drive");
  }
  const { feature } = pending;

  const params = request.nextUrl.searchParams;
  if (params.get("error")) return finish(request, "denied", feature);

  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state || !safeEqual(state, pending.state)) {
    return finish(request, "error", feature);
  }

  let tokens: { refresh_token?: string; scope?: string };
  try {
    const tokenResponse = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: redirectUri(request),
        code_verifier: pending.verifier,
      }),
      cache: "no-store",
    });
    if (!tokenResponse.ok) return finish(request, "error", feature);
    tokens = await tokenResponse.json();
  } catch {
    return finish(request, "error", feature);
  }

  // The user can untick a permission on the consent screen.
  const granted = (tokens.scope ?? "").split(" ").filter(Boolean);
  if (!tokens.refresh_token || !granted.includes(FEATURE_SCOPES[feature])) {
    return finish(request, "denied", feature);
  }

  const response = finish(request, "connected", feature);
  response.cookies.set(
    REFRESH_COOKIE,
    sealCredential(
      { refreshToken: tokens.refresh_token, scopes: granted },
      config.clientSecret
    ),
    cookieOptions(REFRESH_COOKIE_MAX_AGE)
  );
  return response;
}
