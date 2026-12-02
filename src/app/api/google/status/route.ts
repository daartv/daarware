import { NextResponse, type NextRequest } from "next/server";
import {
  NO_STORE,
  connectedFeatures,
  getGoogleConfig,
  readCredential,
} from "@/lib/server/google-oauth";

// Tells the settings page whether Google is set up on this server and which
// features this browser has connected. Reveals nothing about the tokens.
export async function GET(request: NextRequest) {
  const config = getGoogleConfig();
  const credential = config ? readCredential(request, config) : null;

  return NextResponse.json(
    { configured: !!config, ...connectedFeatures(credential) },
    { headers: NO_STORE }
  );
}
