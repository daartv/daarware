import { createHash, randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  FEATURE_SCOPES,
  GOOGLE_AUTH_URL,
  PENDING_COOKIE,
  cookieOptions,
  getGoogleConfig,
  isGoogleFeature,
  readCredential,
  redirectUri,
  seal,
  type GoogleFeature,
} from "@/lib/server/google-oauth";

// Sends the user to Google's consent screen (authorization code flow + PKCE).
// ?feature=drive (default) or ?feature=health picks which permission to add.
export async function GET(request: NextRequest) {
  const requested = request.nextUrl.searchParams.get("feature");
  const feature: GoogleFeature = isGoogleFeature(requested) ? requested : "drive";

  const config = getGoogleConfig();
  if (!config) {
    return NextResponse.redirect(
      new URL(`/settings?google=not_configured&feature=${feature}`, request.url)
    );
  }

  const state = randomBytes(16).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");

  // Ask again for what is already connected, so the new token covers both
  // features and the earlier one keeps working.
  const known: string[] = Object.values(FEATURE_SCOPES);
  const alreadyGranted =
    readCredential(request, config)?.scopes.filter((scope) => known.includes(scope)) ?? [];
  const scopes = new Set([...alreadyGranted, FEATURE_SCOPES[feature]]);

  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", redirectUri(request));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", [...scopes].join(" "));
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  // offline + consent makes Google return a refresh token every time, which
  // is what lets backups keep running without asking the user again.
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");

  const response = NextResponse.redirect(url);
  response.cookies.set(
    PENDING_COOKIE,
    seal(JSON.stringify({ state, verifier, feature }), config.clientSecret),
    cookieOptions(10 * 60)
  );
  return response;
}
