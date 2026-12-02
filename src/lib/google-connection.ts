// The one Google sign-in behind both features (Drive backup, Health export).

import { applyDriveStatus, resetDriveConnection } from "@/lib/drive-backup";
import { clearGoogleAccess } from "@/lib/google-api";
import { applyHealthStatus, resetHealthConnection } from "@/lib/health-export";

export interface GoogleStatus {
  /** The server has Google credentials. */
  configured: boolean;
  drive: boolean;
  health: boolean;
}

let inFlight: Promise<GoogleStatus> | null = null;

/** Asks the server what this browser is connected to and updates both features. */
export function refreshGoogleStatus(): Promise<GoogleStatus> {
  inFlight ??= (async () => {
    try {
      const response = await fetch("/api/google/status", { cache: "no-store" });
      if (!response.ok) throw new Error("Couldn't check the Google connection.");
      const status: GoogleStatus = await response.json();
      applyDriveStatus(status);
      applyHealthStatus(status);
      return status;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/**
 * Removes the app's access to the Google account. Google revokes Drive and
 * Health together; there is no way to drop just one.
 */
export async function disconnectGoogle(): Promise<void> {
  const response = await fetch("/api/google/disconnect", { method: "POST" });
  if (!response.ok) throw new Error("Couldn't disconnect from Google.");
  clearGoogleAccess();
  resetDriveConnection();
  resetHealthConnection();
}
