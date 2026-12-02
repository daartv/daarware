"use client";

import { useEffect } from "react";
import { liveQuery } from "dexie";
import { db } from "@/lib/db";
import {
  flushHealthDeletes,
  onWorkoutsChanged,
  retryHealthSync,
} from "@/lib/health-export";
import { useHealthExport } from "@/lib/hooks/use-health-export";

/**
 * Watches the workouts while Google Health is connected and adds each new
 * one shortly after it is saved. Renders nothing.
 */
export function HealthAutoExport() {
  const { sync } = useHealthExport();
  const connected = sync.connected;

  useEffect(() => {
    if (!connected) return;

    // Emits once now, then again after every change to the workouts.
    const subscription = liveQuery(() => db.workoutLogs.toArray()).subscribe({
      next: onWorkoutsChanged,
      error: () => undefined,
    });
    void flushHealthDeletes();
    window.addEventListener("online", retryHealthSync);

    return () => {
      subscription.unsubscribe();
      window.removeEventListener("online", retryHealthSync);
    };
  }, [connected]);

  return null;
}
