"use client";

import { useSyncExternalStore } from "react";
import {
  getServerSnapshot,
  getSnapshot,
  subscribe,
  type HealthExportStore,
} from "@/lib/health-export";

export function useHealthExport(): HealthExportStore {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
