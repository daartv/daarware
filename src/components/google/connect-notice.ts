import type { GoogleFeature } from "@/lib/google-api";

export type Notice = { text: string; tone: "ok" | "error" };

const SERVICE: Record<GoogleFeature, string> = {
  drive: "Google Drive",
  health: "Google Health",
};

/**
 * Reads the result the sign-in callback left in the URL
 * (/settings?google=connected&feature=health) and removes it. Each settings
 * section calls this for its own feature.
 */
export function takeConnectResult(
  feature: GoogleFeature,
  /** What the server reports for this feature right now. */
  connected: boolean
): Notice | null {
  const params = new URLSearchParams(window.location.search);
  const result = params.get("google");
  if (!result || params.get("feature") !== feature) return null;

  window.history.replaceState(null, "", window.location.pathname);
  const service = SERVICE[feature];
  switch (result) {
    case "connected":
      // Sign-in succeeded but the cookie holding the connection did not
      // reach this browser (blocked cookies, or a different browser window).
      if (!connected) {
        return {
          text: `Signed in, but the ${service} connection was not saved in this browser. Try again.`,
          tone: "error",
        };
      }
      return { text: `${service} connected`, tone: "ok" };
    case "denied":
      return { text: `${service} access was not granted`, tone: "error" };
    case "not_configured":
      return { text: "Google is not set up on this server", tone: "error" };
    default:
      return { text: `Couldn't connect to ${service}. Try again.`, tone: "error" };
  }
}

export const DISABLED_BUTTON = "disabled:opacity-50 disabled:pointer-events-none";
