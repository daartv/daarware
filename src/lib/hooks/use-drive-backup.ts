"use client";

import { useSyncExternalStore } from "react";
import {
  getServerSnapshot,
  getSnapshot,
  subscribe,
  type DriveBackupStore,
} from "@/lib/drive-backup";

export function useDriveBackup(): DriveBackupStore {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
