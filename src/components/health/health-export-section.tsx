"use client";

import { useEffect, useState } from "react";
import {
  checkHealthLinked,
  exportWorkouts,
  retryHealthSync,
  setAutoExport,
} from "@/lib/health-export";
import { refreshGoogleStatus } from "@/lib/google-connection";
import { useDriveBackup } from "@/lib/hooks/use-drive-backup";
import { useHealthExport } from "@/lib/hooks/use-health-export";
import {
  DISABLED_BUTTON,
  takeConnectResult,
  type Notice,
} from "@/components/google/connect-notice";

function workouts(count: number): string {
  return `${count} workout${count === 1 ? "" : "s"}`;
}

export function HealthExportSection() {
  const { sync, runtime } = useHealthExport();
  // Whether the server has Google credentials is tracked with the Drive state.
  const configured = useDriveBackup().runtime.configured;
  const [notice, setNotice] = useState<Notice | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const status = await refreshGoogleStatus().catch(() => null);
      if (cancelled) return;

      const result = takeConnectResult("health", !!status?.health);
      if (result) setNotice(result);
      // Right after connecting, find out whether the account can take workouts.
      if (status?.health && result?.tone === "ok") await checkHealthLinked();
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const counts = runtime.counts;
  const notExported = counts ? counts.waiting + counts.past : 0;
  const exporting = runtime.activity === "exporting";

  const handleExportAll = async () => {
    if (!confirm(`Add ${workouts(notExported)} to Google Health?`)) return;
    setNotice(null);
    try {
      const { exported } = await exportWorkouts("all");
      setNotice({ text: `Added ${workouts(exported)} to Google Health`, tone: "ok" });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Export failed", tone: "error" });
    }
  };

  const handleCheckAgain = async () => {
    setNotice(null);
    setChecking(true);
    try {
      if (await checkHealthLinked()) {
        retryHealthSync();
        setNotice({ text: "Google Health is ready", tone: "ok" });
      }
    } finally {
      setChecking(false);
    }
  };

  // Nothing to offer until Google is set up; the Drive section explains how.
  if (!configured) return null;

  return (
    <>
      <section>
        <h2 className="cyber-heading mb-2">Google Health</h2>

        {!sync.connected ? (
          <div className="space-y-2">
            <div className="cyber-card text-xs text-cyber-text-muted space-y-1">
              {sync.reconnectNeeded && (
                <p className="text-cyber-red">
                  The Google Health connection was lost, so export has stopped. Connect again to
                  resume.
                </p>
              )}
              <p>
                Adds each finished workout to Google Health as a strength training session, with
                your sets in its notes. DaarWare can add and remove its own workouts but cannot
                read your health data.
              </p>
            </div>
            <a
              href="/api/google/auth/start?feature=health"
              className="cyber-btn cyber-btn-primary w-full"
            >
              Connect Google Health
            </a>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="cyber-card text-xs space-y-2">
              <div className="flex items-center justify-between gap-3">
                <span className="text-cyber-text-muted">In Google Health</span>
                <span className="font-mono text-right">
                  {exporting && runtime.progress
                    ? `Adding ${runtime.progress.done + 1} of ${runtime.progress.total}…`
                    : counts
                      ? `${counts.exported} of ${workouts(counts.exported + notExported)}`
                      : "Checking…"}
                </span>
              </div>
              {counts && counts.unexportable > 0 && (
                <p className="text-cyber-text-muted">
                  {workouts(counts.unexportable)} can&apos;t be added:{" "}
                  {counts.unexportable === 1 ? "it was" : "they were"} logged without a usable
                  start and end time.
                </p>
              )}
              {runtime.linked === false && (
                <p className="text-cyber-yellow">
                  This Google account isn&apos;t set up in Google Health yet. Open the Google
                  Health app, sign in with this account, then check again.
                </p>
              )}
              {runtime.error && runtime.linked !== false && (
                <p className="text-cyber-red">{runtime.error}</p>
              )}
              <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer">
                <span className="text-cyber-text-muted">Add new workouts automatically</span>
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-cyber-cyan"
                  checked={sync.autoExport}
                  onChange={(event) => setAutoExport(event.target.checked)}
                />
              </label>
            </div>

            {runtime.linked === false ? (
              <button
                onClick={handleCheckAgain}
                disabled={checking}
                className={`cyber-btn w-full ${DISABLED_BUTTON}`}
              >
                {checking ? "Checking..." : "Check Again"}
              </button>
            ) : (
              notExported > 0 && (
                <button
                  onClick={handleExportAll}
                  disabled={exporting}
                  className={`cyber-btn w-full ${DISABLED_BUTTON}`}
                >
                  {exporting ? "Adding..." : `Add ${workouts(notExported)} Now`}
                </button>
              )
            )}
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

      <div className="cyber-divider" />
    </>
  );
}
