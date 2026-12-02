// Google Health export, browser side.
//
// Each finished workout becomes one "exercise" data point of type
// STRENGTH_TRAINING in the user's Google Health account. Google Health has no
// fields for sets and reps, so those go into the data point's notes.
//
// The app holds a write-only permission: it can add workouts and edit or
// delete the ones it added, and cannot read any health data.

import { db, type WorkoutLog } from "@/lib/db";
import { getExerciseById } from "@/lib/exercise-data";
import { GoogleApiError, googleFetch } from "@/lib/google-api";

const HEALTH_API = "https://health.googleapis.com/v4";
const EXERCISE_POINTS = `${HEALTH_API}/users/me/dataTypes/exercise/dataPoints`;
const STORAGE_KEY = "daarware.googleHealth";
const AUTO_EXPORT_DELAY_MS = 1500;
// Google allows 300 requests a minute per user. Pausing between workouts
// keeps a large first export under that.
const PAUSE_BETWEEN_EXPORTS_MS = 250;
const MAX_DURATION_MS = 24 * 60 * 60 * 1000;
const MAX_NOTES_LENGTH = 1000;

// --- Types ---

/** Kept in localStorage. Describes this device only. */
export interface HealthSyncState {
  connected: boolean;
  /** The connection was lost without the user asking for it. */
  reconnectNeeded: boolean;
  autoExport: boolean;
  /** Workouts saved from this moment on are exported automatically. Older ones wait for the user. */
  autoExportSince?: string;
  /** Workouts deleted here whose Google Health entry still has to be removed. */
  pendingDeletes: string[];
}

export interface HealthCounts {
  exported: number;
  /** Saved since Health was connected and not exported yet. */
  waiting: number;
  /** Saved before Health was connected and not exported. */
  past: number;
  /** No usable start and end time, so they cannot be exported. */
  unexportable: number;
}

export interface HealthRuntimeState {
  activity: "idle" | "exporting";
  progress: { done: number; total: number } | null;
  /** False when the Google account has no Google Health profile yet. */
  linked: boolean | undefined;
  error: string | null;
  counts: HealthCounts | null;
}

export interface HealthExportStore {
  sync: HealthSyncState;
  runtime: HealthRuntimeState;
}

// --- Store (read by React through useSyncExternalStore) ---

const DEFAULT_SYNC: HealthSyncState = {
  connected: false,
  reconnectNeeded: false,
  autoExport: true,
  pendingDeletes: [],
};

const DEFAULT_STORE: HealthExportStore = {
  sync: DEFAULT_SYNC,
  runtime: {
    activity: "idle",
    progress: null,
    linked: undefined,
    error: null,
    counts: null,
  },
};

let store: HealthExportStore = DEFAULT_STORE;
let loaded = false;
const listeners = new Set<() => void>();

function readSyncFromStorage(): HealthSyncState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? { ...DEFAULT_SYNC, ...JSON.parse(raw) } : DEFAULT_SYNC;
  } catch {
    return DEFAULT_SYNC;
  }
}

function ensureLoaded(): void {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  store = { ...store, sync: readSyncFromStorage() };
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    store = { ...store, sync: readSyncFromStorage() };
    emit();
  });
}

function emit(): void {
  listeners.forEach((listener) => listener());
}

function saveSync(patch: Partial<HealthSyncState>): void {
  ensureLoaded();
  store = { ...store, sync: { ...store.sync, ...patch } };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store.sync));
  } catch {
    // Storage full or blocked: the state still works for this session.
  }
  emit();
}

function setRuntime(patch: Partial<HealthRuntimeState>): void {
  store = { ...store, runtime: { ...store.runtime, ...patch } };
  emit();
}

export function subscribe(listener: () => void): () => void {
  ensureLoaded();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSnapshot(): HealthExportStore {
  ensureLoaded();
  return store;
}

export function getServerSnapshot(): HealthExportStore {
  return DEFAULT_STORE;
}

// --- Turning a workout into a Google Health data point ---

function isoDate(date: Date, local: boolean): string {
  if (!local) return date.toISOString().slice(0, 10);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * The workout's real start and end, or null when the app did not record
 * them. A workout entered afterwards for another day has no real times, so
 * it is left out instead of being written to Health with made-up ones.
 */
export function healthInterval(log: WorkoutLog): { start: Date; end: Date } | null {
  if (!log.startedAt || !log.createdAt) return null;
  const start = new Date(log.startedAt);
  const end = new Date(log.createdAt);
  const duration = end.getTime() - start.getTime();
  if (!(duration > 0 && duration <= MAX_DURATION_MS)) return null;

  // The log's date must be the day it was actually recorded on. The date
  // field may hold either the local or the UTC calendar day.
  const recordedOn = [start, end].flatMap((moment) => [
    isoDate(moment, true),
    isoDate(moment, false),
  ]);
  return recordedOn.includes(log.date) ? { start, end } : null;
}

function utcOffset(moment: Date): string {
  return `${-moment.getTimezoneOffset() * 60}s`;
}

/** Sets as text, weight x reps: "Bench Press: 80x5, 85x5" or "Pullups: 8 reps". */
export function workoutNotes(log: WorkoutLog): string {
  const lines = log.exercises.map((exercise) => {
    const name = getExerciseById(exercise.exerciseId)?.name ?? exercise.exerciseId;
    const sets = exercise.sets
      .map((set) => (set.weight > 0 ? `${set.weight}x${set.reps}` : `${set.reps} reps`))
      .join(", ");
    return `${name}: ${sets}`;
  });
  const text = [log.notes?.trim(), ...lines].filter(Boolean).join("\n");
  return text.length > MAX_NOTES_LENGTH
    ? `${text.slice(0, MAX_NOTES_LENGTH - 1)}…`
    : text;
}

export function buildDataPoint(log: WorkoutLog, interval: { start: Date; end: Date }) {
  return {
    // The user logged this by hand; no sensor measured it.
    dataSource: { recordingMethod: "MANUAL" },
    exercise: {
      exerciseType: "STRENGTH_TRAINING",
      // Required by the API, though Google shows its own name for this type.
      displayName: log.name,
      interval: {
        startTime: interval.start.toISOString(),
        startUtcOffset: utcOffset(interval.start),
        endTime: interval.end.toISOString(),
        endUtcOffset: utcOffset(interval.end),
      },
      // Required by the API. The app has no calories or heart rate to report.
      metricsSummary: {},
      notes: workoutNotes(log),
    },
  };
}

// --- Google Health requests ---

async function healthFetch(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await googleFetch("health", url, init);
  } catch (error) {
    if (error instanceof GoogleApiError) {
      if (error.code === "not_connected") {
        saveSync({
          connected: false,
          reconnectNeeded: store.sync.connected || store.sync.reconnectNeeded,
        });
      }
      // The Google account has never been set up in the Google Health app.
      if (error.reason === "ACCOUNT_NOT_LINKED") setRuntime({ linked: false });
    }
    throw error;
  }
}

interface HealthOperation {
  done?: boolean;
  error?: { message?: string };
  response?: { name?: string };
}

async function createDataPoint(log: WorkoutLog, interval: { start: Date; end: Date }) {
  const response = await healthFetch(EXERCISE_POINTS, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildDataPoint(log, interval)),
  });
  const operation: HealthOperation = await response.json();
  const name = operation.response?.name;
  if (operation.error || !name) {
    throw new GoogleApiError(
      "api_error",
      `Google Health did not confirm the workout was saved${
        operation.error?.message ? `: ${operation.error.message}` : "."
      }`
    );
  }
  return name;
}

async function deleteDataPoint(name: string): Promise<void> {
  // A data point's name starts with its collection, which is where
  // batchDelete is called: users/{user}/dataTypes/exercise.
  const parent = name.split("/dataPoints/")[0];
  const response = await healthFetch(`${HEALTH_API}/${parent}/dataPoints:batchDelete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ names: [name] }),
  });
  const operation: HealthOperation = await response.json();
  if (operation.error) {
    throw new GoogleApiError(
      "api_error",
      `Google Health could not remove the workout: ${operation.error.message ?? "unknown error"}`
    );
  }
}

// --- Operations (one at a time) ---

let queue: Promise<unknown> = Promise.resolve();

function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong";
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isNew(log: WorkoutLog): boolean {
  const since = store.sync.autoExportSince;
  return since !== undefined && log.createdAt >= since;
}

/** Workouts that failed in this session. Automatic export leaves them for a manual retry. */
const failedThisSession = new Set<number>();

/**
 * Adds workouts to Google Health: "new" covers those saved since Health was
 * connected, "all" also covers the older ones. Stops at the first failure.
 */
export function exportWorkouts(scope: "new" | "all"): Promise<{ exported: number }> {
  return exclusive(async () => {
    const manual = scope === "all";
    const candidates = (await db.workoutLogs.toArray()).filter(
      (log) =>
        !log.googleHealth &&
        healthInterval(log) !== null &&
        (manual || (isNew(log) && !failedThisSession.has(log.id)))
    );
    if (candidates.length === 0) return { exported: 0 };

    setRuntime({
      activity: "exporting",
      error: null,
      progress: { done: 0, total: candidates.length },
    });
    let exported = 0;
    try {
      for (const log of candidates) {
        if (exported > 0) await pause(PAUSE_BETWEEN_EXPORTS_MS);
        try {
          const name = await createDataPoint(log, healthInterval(log)!);
          const updated = await db.workoutLogs.update(log.id, {
            googleHealth: { name, exportedAt: new Date().toISOString() },
          });
          // The workout was deleted while it was being exported.
          if (updated === 0) queueDelete(name);
        } catch (error) {
          failedThisSession.add(log.id);
          throw error;
        }
        failedThisSession.delete(log.id);
        exported++;
        setRuntime({ linked: true, progress: { done: exported, total: candidates.length } });
      }
      return { exported };
    } catch (error) {
      setRuntime({ error: errorMessage(error) });
      throw error;
    } finally {
      setRuntime({ activity: "idle", progress: null });
    }
  });
}

function queueDelete(name: string): void {
  saveSync({ pendingDeletes: [...store.sync.pendingDeletes, name] });
}

/** Removes Google Health entries for workouts that were deleted here. */
export function flushHealthDeletes(): Promise<void> {
  return exclusive(async () => {
    if (!store.sync.connected) return;
    for (const name of store.sync.pendingDeletes) {
      try {
        await deleteDataPoint(name);
      } catch (error) {
        // 404: already gone from Google Health, so there is nothing to remove.
        if (!(error instanceof GoogleApiError && error.status === 404)) {
          setRuntime({ error: errorMessage(error) });
          return; // this one and the rest stay queued for the next try
        }
      }
      saveSync({
        pendingDeletes: store.sync.pendingDeletes.filter((entry) => entry !== name),
      });
    }
  });
}

/**
 * Called when a workout is deleted in the app. If it had been exported, its
 * Google Health entry is removed too (now, or once back online).
 */
export function removeFromGoogleHealth(log: WorkoutLog | undefined): void {
  ensureLoaded();
  if (!log?.googleHealth || !store.sync.connected) return;
  queueDelete(log.googleHealth.name);
  void flushHealthDeletes();
}

/** Checks that the Google account has a Google Health profile to write to. */
export async function checkHealthLinked(): Promise<boolean> {
  try {
    await healthFetch(`${HEALTH_API}/users/me/identity`);
    setRuntime({ linked: true, error: null });
    return true;
  } catch (error) {
    if (store.runtime.linked !== false) setRuntime({ error: errorMessage(error) });
    return false;
  }
}

// --- Connection state ---

/** Applies what the server says about this browser's Google connection. */
export function applyHealthStatus(status: { health: boolean }): void {
  ensureLoaded();
  const { connected: wasConnected, reconnectNeeded, autoExportSince } = store.sync;
  if (status.health !== wasConnected || (status.health && reconnectNeeded)) {
    saveSync({
      connected: status.health,
      reconnectNeeded: wasConnected && !status.health,
      // Only workouts saved after connecting are exported without asking.
      autoExportSince: autoExportSince ?? (status.health ? new Date().toISOString() : undefined),
    });
  }
}

/** Clears local Health state after the Google account was disconnected. */
export function resetHealthConnection(): void {
  if (autoTimer) clearTimeout(autoTimer);
  failedThisSession.clear();
  saveSync({
    connected: false,
    reconnectNeeded: false,
    autoExportSince: undefined,
    pendingDeletes: [],
  });
  setRuntime({ linked: undefined, error: null, progress: null });
}

export function setAutoExport(enabled: boolean): void {
  saveSync({ autoExport: enabled });
  if (enabled) scheduleAutoExport();
  else if (autoTimer) clearTimeout(autoTimer);
}

// --- Automatic export ---

let autoTimer: ReturnType<typeof setTimeout> | null = null;
let waitingForAuto = 0;

function scheduleAutoExport(): void {
  if (autoTimer) clearTimeout(autoTimer);
  const { sync, runtime } = store;
  if (!sync.connected || !sync.autoExport || runtime.linked === false || waitingForAuto === 0) {
    return;
  }
  autoTimer = setTimeout(async () => {
    autoTimer = null;
    if (navigator.onLine === false) return; // retried when the device is back online
    try {
      await exportWorkouts("new");
    } catch {
      // The error is in the store for the settings page.
    }
  }, AUTO_EXPORT_DELAY_MS);
}

/**
 * Called with all workouts whenever they change, and once when the app
 * starts. Updates the counts and exports anything new.
 */
export function onWorkoutsChanged(logs: WorkoutLog[]): void {
  const counts: HealthCounts = { exported: 0, waiting: 0, past: 0, unexportable: 0 };
  waitingForAuto = 0;
  for (const log of logs) {
    if (log.googleHealth) counts.exported++;
    else if (healthInterval(log) === null) counts.unexportable++;
    else if (isNew(log)) {
      counts.waiting++;
      if (!failedThisSession.has(log.id)) waitingForAuto++;
    } else counts.past++;
  }
  setRuntime({ counts });
  scheduleAutoExport();
}

/** Tries again after the device comes back online. */
export function retryHealthSync(): void {
  failedThisSession.clear();
  // Workouts that failed are waiting again.
  waitingForAuto = store.runtime.counts?.waiting ?? 0;
  scheduleAutoExport();
  void flushHealthDeletes();
}
