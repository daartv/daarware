"use client";

import { useState } from "react";
import { disconnectGoogle } from "@/lib/google-connection";
import { useDriveBackup } from "@/lib/hooks/use-drive-backup";
import { useHealthExport } from "@/lib/hooks/use-health-export";
import { DISABLED_BUTTON } from "@/components/google/connect-notice";

/**
 * One button for the whole Google connection: Google can only revoke Drive
 * and Health access together.
 */
export function GoogleDisconnect() {
  const drive = useDriveBackup();
  const health = useHealthExport();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const driveOn = drive.sync.connected;
  const healthOn = health.sync.connected;
  if (!driveOn && !healthOn && !error) return null;

  const question =
    driveOn && healthOn
      ? "Disconnect Google? Drive backups and Health export will both stop. Your backup file and the workouts already in Google Health stay where they are."
      : driveOn
        ? "Disconnect Google Drive? Backups will stop. The backup file stays in your Drive."
        : "Disconnect Google Health? Export will stop. Workouts already in Google Health stay there.";

  const handleDisconnect = async () => {
    if (!confirm(question)) return;
    setError(null);
    setWorking(true);
    try {
      await disconnectGoogle();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Disconnect failed");
    } finally {
      setWorking(false);
    }
  };

  const busy =
    working || drive.runtime.activity !== "idle" || health.runtime.activity !== "idle";

  return (
    <>
      <section>
        {(driveOn || healthOn) && (
          <button
            onClick={handleDisconnect}
            disabled={busy}
            className={`cyber-btn cyber-btn-danger w-full ${DISABLED_BUTTON}`}
          >
            {working ? "Disconnecting..." : "Disconnect Google"}
          </button>
        )}
        {error && (
          <p className="text-xs mt-2 text-center font-mono text-cyber-red">{error}</p>
        )}
      </section>

      <div className="cyber-divider" />
    </>
  );
}
