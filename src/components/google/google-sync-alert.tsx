"use client";

import Link from "next/link";
import { useDriveBackup } from "@/lib/hooks/use-drive-backup";
import { useHealthExport } from "@/lib/hooks/use-health-export";

/**
 * Dashboard warnings for the cases where Drive backup or Health export has
 * silently stopped: a lost connection, or something waiting on the user.
 */
export function GoogleSyncAlert() {
  const drive = useDriveBackup();
  const health = useHealthExport();

  const alerts = [
    drive.sync.reconnectNeeded
      ? "Google Drive disconnected. Backups have stopped."
      : drive.sync.connected && drive.runtime.attention
        ? "Drive backup is paused and needs your decision."
        : null,
    health.sync.reconnectNeeded
      ? "Google Health disconnected. Export has stopped."
      : health.sync.connected && health.runtime.linked === false
        ? "Google Health export is waiting for setup."
        : null,
  ].filter((text): text is string => text !== null);

  if (alerts.length === 0) return null;

  return (
    <div className="space-y-2">
      {alerts.map((text) => (
        <Link
          key={text}
          href="/settings"
          className="cyber-card flex items-center justify-between gap-3 py-2 px-3 border-l-2 border-l-cyber-red"
        >
          <p className="text-sm font-medium">{text}</p>
          <span className="cyber-badge cyber-badge-red flex-shrink-0">Fix</span>
        </Link>
      ))}
    </div>
  );
}
