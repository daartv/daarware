// Google Drive backup, browser side.
//
// The server only hands out short-lived access tokens (see google-api.ts).
// Everything else happens here: the browser reads the local database and
// talks to Google Drive directly, so workout data never touches our server.
//
// The backup is one file, "daarware-backup.json", in the user's Drive. Drive
// keeps its previous versions for 30 days (File > Version history).

import {
  collectAllData,
  importAllData,
  serializeBackup,
  type BackupTables,
} from "@/lib/data-transfer";
import { GoogleApiError, googleFetch } from "@/lib/google-api";

const BACKUP_FILE_NAME = "daarware-backup.json";
const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const STORAGE_KEY = "daarware.driveBackup";
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // Drive's limit for multipart uploads
const AUTO_BACKUP_DELAY_MS = 4000;

// --- Types ---

/** Kept in localStorage. Describes this device only, so it is not part of the backup. */
export interface DriveSyncState {
  /** This browser holds a Drive connection (the cookie itself can't be read from here). */
  connected: boolean;
  /** The connection was lost without the user asking for it. */
  reconnectNeeded: boolean;
  autoBackup: boolean;
  /** Hash of this device's data when it last matched the Drive backup. */
  lastLocalHash?: string;
  /** Hash of the Drive backup at that moment. Undefined until the first backup or restore. */
  lastRemoteHash?: string;
}

export interface RemoteBackup {
  id: string;
  modifiedTime: string;
  contentHash: string;
  workouts: number | null;
}

/**
 * Why a backup stopped to ask first:
 * - no-baseline: Drive already has a backup this device has never synced with
 * - remote-changed: another device updated the Drive backup
 * - local-empty: this device has no workouts but the Drive backup does
 */
export type AttentionReason = "no-baseline" | "remote-changed" | "local-empty";

export interface DriveRuntimeState {
  /** Whether the server has Google credentials. Undefined until checked. */
  configured: boolean | undefined;
  activity: "idle" | "backing-up" | "restoring";
  /** This device has changes that are not in Drive yet. */
  pending: boolean;
  attention: AttentionReason | null;
  error: string | null;
  /** The backup file in Drive. Undefined until looked up, null when there is none. */
  remote: RemoteBackup | null | undefined;
}

export interface DriveBackupStore {
  sync: DriveSyncState;
  runtime: DriveRuntimeState;
}

export type BackupResult =
  | { status: "uploaded" | "up-to-date"; workouts: number }
  | {
      status: "needs-confirmation";
      reason: AttentionReason;
      remote: RemoteBackup;
      localWorkouts: number;
    };

// --- Store (read by React through useSyncExternalStore) ---

const DEFAULT_SYNC: DriveSyncState = {
  connected: false,
  reconnectNeeded: false,
  autoBackup: true,
};

const DEFAULT_STORE: DriveBackupStore = {
  sync: DEFAULT_SYNC,
  runtime: {
    configured: undefined,
    activity: "idle",
    pending: false,
    attention: null,
    error: null,
    remote: undefined,
  },
};

let store: DriveBackupStore = DEFAULT_STORE;
let loaded = false;
const listeners = new Set<() => void>();

function readSyncFromStorage(): DriveSyncState {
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
  // Another tab of the app changed the state.
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    store = { ...store, sync: readSyncFromStorage() };
    emit();
  });
}

function emit(): void {
  listeners.forEach((listener) => listener());
}

function saveSync(patch: Partial<DriveSyncState>): void {
  ensureLoaded();
  store = { ...store, sync: { ...store.sync, ...patch } };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store.sync));
  } catch {
    // Storage full or blocked: the state still works for this session.
  }
  emit();
}

function setRuntime(patch: Partial<DriveRuntimeState>): void {
  store = { ...store, runtime: { ...store.runtime, ...patch } };
  emit();
}

export function subscribe(listener: () => void): () => void {
  ensureLoaded();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSnapshot(): DriveBackupStore {
  ensureLoaded();
  return store;
}

export function getServerSnapshot(): DriveBackupStore {
  return DEFAULT_STORE;
}

// --- Drive requests ---

async function driveFetch(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await googleFetch("drive", url, init);
  } catch (error) {
    if (error instanceof GoogleApiError && error.code === "not_connected") {
      // Only flag a lost connection, not a device that was never connected.
      saveSync({
        connected: false,
        reconnectNeeded: store.sync.connected || store.sync.reconnectNeeded,
      });
    }
    throw error;
  }
}

interface DriveFile {
  id: string;
  modifiedTime: string;
  appProperties?: Record<string, string>;
}

const FILE_FIELDS = "id,modifiedTime,appProperties";

function toRemoteBackup(file: DriveFile): RemoteBackup {
  const workouts = Number(file.appProperties?.workouts);
  return {
    id: file.id,
    modifiedTime: file.modifiedTime,
    contentHash: file.appProperties?.contentHash ?? "",
    workouts: Number.isFinite(workouts) ? workouts : null,
  };
}

async function findRemote(): Promise<RemoteBackup | null> {
  // With the drive.file scope this only ever lists files this app created.
  const params = new URLSearchParams({
    q: `name = '${BACKUP_FILE_NAME}' and trashed = false`,
    spaces: "drive",
    orderBy: "modifiedTime desc",
    pageSize: "1",
    fields: `files(${FILE_FIELDS})`,
  });
  const response = await driveFetch(`${DRIVE_API}/files?${params}`);
  const body: { files?: DriveFile[] } = await response.json();
  return body.files?.[0] ? toRemoteBackup(body.files[0]) : null;
}

async function upload(
  fileId: string | null,
  content: string,
  appProperties: Record<string, string>
): Promise<RemoteBackup> {
  if (new Blob([content]).size > MAX_UPLOAD_BYTES) {
    throw new Error("The backup is larger than 5 MB, which this upload method can't send.");
  }

  const boundary = `daarware-${crypto.randomUUID()}`;
  const metadata = fileId
    ? { appProperties }
    : { name: BACKUP_FILE_NAME, mimeType: "application/json", appProperties };
  const body = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(metadata),
    `--${boundary}`,
    "Content-Type: application/json",
    "",
    content,
    `--${boundary}--`,
  ].join("\r\n");

  const path = fileId ? `/files/${encodeURIComponent(fileId)}` : "/files";
  const response = await driveFetch(
    `${DRIVE_UPLOAD_API}${path}?uploadType=multipart&fields=${FILE_FIELDS}`,
    {
      method: fileId ? "PATCH" : "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    }
  );
  return toRemoteBackup(await response.json());
}

// --- Hashing ---

async function hashTables(tables: BackupTables): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(tables));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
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

function attentionFor(
  remote: RemoteBackup,
  localWorkouts: number
): AttentionReason | null {
  const { lastRemoteHash } = store.sync;
  if (lastRemoteHash === undefined) return "no-baseline";
  if (remote.contentHash !== lastRemoteHash) return "remote-changed";
  if (localWorkouts === 0 && (remote.workouts ?? 0) > 0) return "local-empty";
  return null;
}

/**
 * Uploads this device's data to Drive. Without `force` it stops and reports
 * back instead of overwriting a backup that this device might not include.
 */
export function backupToDrive(
  options: { force?: boolean } = {}
): Promise<BackupResult> {
  return exclusive(async () => {
    setRuntime({ activity: "backing-up", error: null });
    try {
      const tables = await collectAllData();
      const hash = await hashTables(tables);
      const workouts = tables.workoutLogs.length;
      const remote = await findRemote();

      if (remote && remote.contentHash === hash) {
        saveSync({ lastLocalHash: hash, lastRemoteHash: hash });
        setRuntime({ remote, attention: null, pending: false });
        return { status: "up-to-date", workouts };
      }

      if (remote && !options.force) {
        const reason = attentionFor(remote, workouts);
        if (reason) {
          setRuntime({ remote, attention: reason, pending: true });
          return {
            status: "needs-confirmation",
            reason,
            remote,
            localWorkouts: workouts,
          };
        }
      }

      const uploaded = await upload(remote?.id ?? null, serializeBackup(tables), {
        contentHash: hash,
        workouts: String(workouts),
      });
      saveSync({ lastLocalHash: hash, lastRemoteHash: hash });
      setRuntime({ remote: uploaded, attention: null, pending: false });
      return { status: "uploaded", workouts };
    } catch (error) {
      setRuntime({ error: errorMessage(error) });
      throw error;
    } finally {
      setRuntime({ activity: "idle" });
    }
  });
}

/** Replaces the data on this device with the Drive backup. */
export function restoreFromDrive(): Promise<{ workouts: number }> {
  return exclusive(async () => {
    setRuntime({ activity: "restoring", error: null });
    try {
      const remote = await findRemote();
      if (!remote) {
        setRuntime({ remote: null });
        throw new Error("There is no backup in Google Drive yet.");
      }

      const response = await driveFetch(
        `${DRIVE_API}/files/${encodeURIComponent(remote.id)}?alt=media`
      );
      await importAllData(await response.text());

      const tables = await collectAllData();
      saveSync({
        lastLocalHash: await hashTables(tables),
        lastRemoteHash: remote.contentHash,
      });
      setRuntime({ remote, attention: null, pending: false });
      return { workouts: tables.workoutLogs.length };
    } catch (error) {
      setRuntime({ error: errorMessage(error) });
      throw error;
    } finally {
      setRuntime({ activity: "idle" });
    }
  });
}

/** Looks up the backup file in Drive so the settings page can describe it. */
export async function refreshRemote(): Promise<void> {
  try {
    setRuntime({ remote: await findRemote(), error: null });
  } catch (error) {
    setRuntime({ error: errorMessage(error) });
  }
}

/** Applies what the server says about this browser's Google connection. */
export function applyDriveStatus(status: { configured: boolean; drive: boolean }): void {
  const { connected: wasConnected, reconnectNeeded } = store.sync;
  if (status.drive !== wasConnected || (status.drive && reconnectNeeded)) {
    saveSync({
      connected: status.drive,
      // Connected before, but the server no longer has a token for us.
      reconnectNeeded: wasConnected && !status.drive,
    });
  }
  setRuntime({ configured: status.configured });
}

/** Clears local Drive state after the Google account was disconnected. */
export function resetDriveConnection(): void {
  if (autoTimer) clearTimeout(autoTimer);
  // Forget the baseline too: the next connection may be a different account.
  saveSync({
    connected: false,
    reconnectNeeded: false,
    lastLocalHash: undefined,
    lastRemoteHash: undefined,
  });
  setRuntime({ remote: undefined, attention: null, error: null, pending: false });
}

export function setAutoBackup(enabled: boolean): void {
  saveSync({ autoBackup: enabled });
  if (enabled) retryAutoBackup();
  else if (autoTimer) clearTimeout(autoTimer);
}

// --- Automatic backup ---

let autoTimer: ReturnType<typeof setTimeout> | null = null;
let changeSequence = 0;

function scheduleAutoBackup(): void {
  if (autoTimer) clearTimeout(autoTimer);
  const { sync, runtime } = store;
  // Once a backup has stopped to ask, wait for the user's answer instead of
  // asking Drive again on every change.
  if (!sync.connected || !sync.autoBackup || !runtime.pending || runtime.attention) {
    return;
  }
  autoTimer = setTimeout(runAutoBackup, AUTO_BACKUP_DELAY_MS);
}

async function runAutoBackup(): Promise<void> {
  autoTimer = null;
  if (!store.sync.connected || !store.sync.autoBackup) return;
  if (navigator.onLine === false) return; // retried when the device is back online
  try {
    await backupToDrive();
  } catch {
    // The error is in the store for the settings page. The next change,
    // the next app start or coming back online tries again.
  }
}

/**
 * Called with the current data whenever the local database changes, and once
 * when the app starts. Schedules a backup when the data differs from Drive.
 */
export async function onLocalDataChanged(tables: BackupTables): Promise<void> {
  const sequence = ++changeSequence;
  const hash = await hashTables(tables);
  if (sequence !== changeSequence) return; // a newer change is already being handled

  setRuntime({ pending: hash !== store.sync.lastLocalHash });
  scheduleAutoBackup();
}

/** Tries again after the device comes back online or the user turns auto-backup on. */
export function retryAutoBackup(): void {
  scheduleAutoBackup();
}
