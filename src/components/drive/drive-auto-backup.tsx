"use client";

import { useEffect } from "react";
import { liveQuery } from "dexie";
import { collectAllData } from "@/lib/data-transfer";
import { onLocalDataChanged, retryAutoBackup } from "@/lib/drive-backup";
import { useDriveBackup } from "@/lib/hooks/use-drive-backup";

/**
 * Watches the local database while Google Drive is connected and backs it up
 * a few seconds after any change. Renders nothing.
 */
export function DriveAutoBackup() {
  const { sync } = useDriveBackup();
  const connected = sync.connected;

  useEffect(() => {
    if (!connected) return;

    // Emits once now, then again after every write to any of the tables.
    const subscription = liveQuery(collectAllData).subscribe({
      next: (tables) => void onLocalDataChanged(tables),
      error: () => undefined,
    });
    window.addEventListener("online", retryAutoBackup);

    return () => {
      subscription.unsubscribe();
      window.removeEventListener("online", retryAutoBackup);
    };
  }, [connected]);

  return null;
}
