"use client";

import { useEffect, useState } from "react";
import {
  backupToDrive,
  refreshRemote,
  restoreFromDrive,
  setAutoBackup,
  type AttentionReason,
  type BackupResult,
  type RemoteBackup,
} from "@/lib/drive-backup";
import { refreshGoogleStatus } from "@/lib/google-connection";
import { useDriveBackup } from "@/lib/hooks/use-drive-backup";
import {
  DISABLED_BUTTON,
  takeConnectResult,
  type Notice,
} from "@/components/google/connect-notice";

const ATTENTION_TEXT: Record<AttentionReason, string> = {
  "no-baseline":
    "Drive already has a backup. Restore it to this device, or replace it with this device's data.",
  "remote-changed":
    "Another device updated the Drive backup. Restore it here, or replace it with this device's data.",
  "local-empty":
    "This device has no workouts but the Drive backup does. Automatic backup is paused so it isn't overwritten.",
};

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function workoutCount(count: number | null): string {
  if (count === null) return "unknown number of workouts";
  return `${count} workout${count === 1 ? "" : "s"}`;
}

function describeRemote(remote: RemoteBackup): string {
  return `${workoutCount(remote.workouts)}, saved ${formatWhen(remote.modifiedTime)}`;
}

function overwriteQuestion(
  result: Extract<BackupResult, { status: "needs-confirmation" }>
): string {
  const local = workoutCount(result.localWorkouts);
  const remote = describeRemote(result.remote);
  switch (result.reason) {
    case "local-empty":
      return `This device has no workouts, but the Drive backup has ${remote}.\n\nReplace the Drive backup with this device's empty data?`;
    case "remote-changed":
      return `The Drive backup was updated from another device (${remote}).\n\nReplace it with this device's data (${local})?`;
    case "no-baseline":
      return `Google Drive already has a backup (${remote}).\n\nReplace it with this device's data (${local})?`;
  }
}

export function DriveBackupSection() {
  const { sync, runtime } = useDriveBackup();
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const status = await refreshGoogleStatus().catch(() => null);
      if (cancelled) return;

      const result = takeConnectResult("drive", !!status?.drive);
      if (result) setNotice(result);
      if (status?.drive) await refreshRemote();
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const busy = runtime.activity !== "idle";

  const handleBackup = async () => {
    setNotice(null);
    try {
      let result = await backupToDrive();
      if (result.status === "needs-confirmation") {
        if (!confirm(overwriteQuestion(result))) return;
        result = await backupToDrive({ force: true });
      }
      if (result.status === "uploaded") {
        setNotice({ text: `Backed up ${workoutCount(result.workouts)} to Drive`, tone: "ok" });
      } else if (result.status === "up-to-date") {
        setNotice({ text: "Drive backup is already up to date", tone: "ok" });
      }
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Backup failed", tone: "error" });
    }
  };

  const handleRestore = async () => {
    setNotice(null);
    const remote = runtime.remote;
    const question = remote
      ? `Replace everything on this device with the Drive backup (${describeRemote(remote)})?\n\nAnything on this device that isn't in that backup will be lost.`
      : "Replace everything on this device with the backup in Google Drive?";
    if (!confirm(question)) return;
    try {
      const { workouts } = await restoreFromDrive();
      setNotice({ text: `Restored ${workoutCount(workouts)} from Drive`, tone: "ok" });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Restore failed", tone: "error" });
    }
  };

  let deviceBadge: { label: string; className: string };
  if (runtime.activity === "backing-up") {
    deviceBadge = { label: "Backing up", className: "cyber-badge-cyan" };
  } else if (runtime.activity === "restoring") {
    deviceBadge = { label: "Restoring", className: "cyber-badge-cyan" };
  } else if (runtime.attention) {
    deviceBadge = { label: "Paused", className: "cyber-badge-red" };
  } else if (runtime.pending) {
    deviceBadge = { label: "Not backed up", className: "cyber-badge-yellow" };
  } else {
    deviceBadge = { label: "Backed up", className: "cyber-badge-green" };
  }

  return (
    <section>
      <h2 className="cyber-heading mb-2">Google Drive Backup</h2>

      {runtime.configured === undefined ? (
        <div className="cyber-card text-xs text-cyber-text-muted">Checking…</div>
      ) : !runtime.configured ? (
        <div className="cyber-card text-xs text-cyber-text-muted space-y-1">
          <p>Not set up on this server yet.</p>
          <p>
            Add <span className="font-mono text-cyber-text">GOOGLE_CLIENT_ID</span> and{" "}
            <span className="font-mono text-cyber-text">GOOGLE_CLIENT_SECRET</span> to the
            environment, then restart. The README has the steps.
          </p>
        </div>
      ) : !sync.connected ? (
        <div className="space-y-2">
          <div className="cyber-card text-xs text-cyber-text-muted space-y-1">
            {sync.reconnectNeeded && (
              <p className="text-cyber-red">
                The Drive connection was lost, so backups have stopped. Connect again to resume.
              </p>
            )}
            <p>
              Keeps a copy of your workouts, records, plans and favorites in your own Google
              Drive, updated automatically. DaarWare can only see the one backup file it creates.
            </p>
          </div>
          <a href="/api/google/auth/start?feature=drive" className="cyber-btn cyber-btn-primary w-full">
            Connect Google Drive
          </a>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="cyber-card text-xs space-y-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-cyber-text-muted">Drive backup</span>
              <span className="font-mono text-right">
                {runtime.remote === undefined
                  ? "Checking…"
                  : runtime.remote === null
                    ? "None yet"
                    : describeRemote(runtime.remote)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-cyber-text-muted">This device</span>
              <span className={`cyber-badge ${deviceBadge.className}`}>{deviceBadge.label}</span>
            </div>
            {runtime.attention && (
              <p className="text-cyber-yellow">{ATTENTION_TEXT[runtime.attention]}</p>
            )}
            {runtime.error && <p className="text-cyber-red">{runtime.error}</p>}
            <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
              <span className="text-cyber-text-muted">Back up automatically after changes</span>
              <input
                type="checkbox"
                className="h-4 w-4 accent-cyber-cyan"
                checked={sync.autoBackup}
                onChange={(event) => setAutoBackup(event.target.checked)}
              />
            </label>
          </div>

          <button
            onClick={handleBackup}
            disabled={busy}
            className={`cyber-btn w-full ${DISABLED_BUTTON}`}
          >
            {runtime.activity === "backing-up" ? "Backing up..." : "Back Up Now"}
          </button>
          <button
            onClick={handleRestore}
            disabled={busy || runtime.remote === null}
            className={`cyber-btn w-full ${DISABLED_BUTTON}`}
          >
            {runtime.activity === "restoring" ? "Restoring..." : "Restore From Drive"}
          </button>
        </div>
      )}

      {/* A success message is about a live connection; drop it after a disconnect. */}
      {notice && (notice.tone === "error" || sync.connected) && (
        <p
          className={`text-xs mt-2 text-center font-mono ${
            notice.tone === "ok" ? "text-cyber-green" : "text-cyber-red"
          }`}
        >
          {notice.text}
        </p>
      )}
    </section>
  );
}
