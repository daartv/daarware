// Server-only helpers for the Google Drive backup OAuth flow.
// Import this from Route Handlers only: it reads the client secret.

import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import type { NextRequest } from "next/server";

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";

/**
 * drive.file only reaches files this app created, so the app can never read
 * anything else in the user's Drive.
 */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

/**
 * Write-only: the app can add workouts to Google Health and edit or delete
 * the ones it added. It cannot read any health data.
 */
export const HEALTH_SCOPE =
  "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.writeonly";

/** Each feature is connected separately, so Drive backup never asks for health access. */
export const FEATURE_SCOPES = {
  drive: DRIVE_SCOPE,
  health: HEALTH_SCOPE,
} as const;

export type GoogleFeature = keyof typeof FEATURE_SCOPES;

export function isGoogleFeature(value: string | null): value is GoogleFeature {
  return value !== null && Object.hasOwn(FEATURE_SCOPES, value);
}

/** Holds the state and PKCE verifier while the user is on Google's consent screen. */
export const PENDING_COOKIE = "dw_gd_pending";
/** Holds the encrypted refresh token. JavaScript in the page can never read it. */
export const REFRESH_COOKIE = "dw_gd_rt";

const COOKIE_PATH = "/api/google";

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
}

export function getGoogleConfig(): GoogleConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function redirectUri(request: NextRequest): string {
  return `${request.nextUrl.origin}/api/google/auth/callback`;
}

export function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: COOKIE_PATH,
    maxAge,
  };
}

// --- Cookie encryption (AES-256-GCM, key derived from the client secret) ---

function cookieKey(secret: string): Buffer {
  return Buffer.from(
    hkdfSync("sha256", secret, "", "daarware-drive-cookie-v1", 32)
  );
}

export function seal(plain: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cookieKey(secret), iv);
  const encrypted = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString(
    "base64url"
  );
}

export function unseal(sealed: string | undefined, secret: string): string | null {
  if (!sealed) return null;
  try {
    const buf = Buffer.from(sealed, "base64url");
    if (buf.length <= 28) return null;
    const decipher = createDecipheriv(
      "aes-256-gcm",
      cookieKey(secret),
      buf.subarray(0, 12)
    );
    decipher.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([
      decipher.update(buf.subarray(28)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

// --- The stored Google connection ---

export interface GoogleCredential {
  refreshToken: string;
  /** Scopes the user granted, as reported by Google. */
  scopes: string[];
}

export function sealCredential(credential: GoogleCredential, secret: string): string {
  return seal(JSON.stringify(credential), secret);
}

export function readCredential(
  request: NextRequest,
  config: GoogleConfig
): GoogleCredential | null {
  const json = unseal(request.cookies.get(REFRESH_COOKIE)?.value, config.clientSecret);
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Partial<GoogleCredential>;
    if (typeof parsed.refreshToken !== "string" || !Array.isArray(parsed.scopes)) {
      return null;
    }
    return { refreshToken: parsed.refreshToken, scopes: parsed.scopes };
  } catch {
    return null;
  }
}

export function connectedFeatures(credential: GoogleCredential | null) {
  return {
    drive: !!credential?.scopes.includes(DRIVE_SCOPE),
    health: !!credential?.scopes.includes(HEALTH_SCOPE),
  };
}

/**
 * The token and disconnect endpoints act on the user's cookie, so they only
 * answer requests made by this app's own pages.
 */
export function isSameOrigin(request: NextRequest): boolean {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite) return fetchSite === "same-origin";

  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export const NO_STORE = { "Cache-Control": "no-store" };
