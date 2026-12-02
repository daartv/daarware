import {
  db,
  type FavoriteExercise,
  type PersonalRecord,
  type UserSettings,
  type WorkoutLog,
  type WorkoutTemplate,
} from "@/lib/db";

/** Everything the user has created, as plain data. */
export interface BackupTables {
  workoutLogs: WorkoutLog[];
  workoutTemplates: WorkoutTemplate[];
  personalRecords: PersonalRecord[];
  userSettings: UserSettings[];
  favorites: FavoriteExercise[];
}

/**
 * Version 1 files have no favorites. Importing one leaves the favorites on
 * this device alone.
 */
interface ExportData extends Omit<BackupTables, "favorites"> {
  version: 1 | 2;
  exportedAt: string;
  favorites?: FavoriteExercise[];
}

export async function collectAllData(): Promise<BackupTables> {
  const [workoutLogs, workoutTemplates, personalRecords, userSettings, favorites] =
    await Promise.all([
      db.workoutLogs.toArray(),
      db.workoutTemplates.toArray(),
      db.personalRecords.toArray(),
      db.userSettings.toArray(),
      db.favorites.toArray(),
    ]);
  return { workoutLogs, workoutTemplates, personalRecords, userSettings, favorites };
}

export function serializeBackup(tables: BackupTables, pretty = false): string {
  const data: ExportData = {
    version: 2,
    exportedAt: new Date().toISOString(),
    ...tables,
  };
  return JSON.stringify(data, null, pretty ? 2 : undefined);
}

export async function exportAllData(): Promise<string> {
  return serializeBackup(await collectAllData(), true);
}

function parseBackup(jsonStr: string): ExportData {
  const data = JSON.parse(jsonStr) as Partial<ExportData> | null;

  if (!data || typeof data !== "object") {
    throw new Error("Not a DaarWare backup file");
  }
  if (data.version !== 1 && data.version !== 2) {
    throw new Error(`Unsupported export version: ${data.version}`);
  }
  // Checked before anything is deleted, so a wrong file can't wipe the data.
  const required = [
    "workoutLogs",
    "workoutTemplates",
    "personalRecords",
    "userSettings",
  ] as const;
  for (const table of required) {
    if (!Array.isArray(data[table])) {
      throw new Error(`Backup file is missing "${table}"`);
    }
  }
  if (data.favorites !== undefined && !Array.isArray(data.favorites)) {
    throw new Error('Backup file has an invalid "favorites" list');
  }
  return data as ExportData;
}

/** Replaces the data on this device with the contents of a backup file. */
export async function importAllData(jsonStr: string): Promise<void> {
  const data = parseBackup(jsonStr);

  await db.transaction(
    "rw",
    [
      db.workoutLogs,
      db.workoutTemplates,
      db.personalRecords,
      db.userSettings,
      db.favorites,
    ],
    async () => {
      await db.workoutLogs.clear();
      await db.workoutTemplates.clear();
      await db.personalRecords.clear();
      await db.userSettings.clear();

      if (data.workoutLogs.length) await db.workoutLogs.bulkAdd(data.workoutLogs);
      if (data.workoutTemplates.length) await db.workoutTemplates.bulkAdd(data.workoutTemplates);
      if (data.personalRecords.length) await db.personalRecords.bulkAdd(data.personalRecords);
      if (data.userSettings.length) await db.userSettings.bulkAdd(data.userSettings);

      if (data.favorites) {
        await db.favorites.clear();
        if (data.favorites.length) await db.favorites.bulkAdd(data.favorites);
      }
    }
  );
}

export async function clearAllData(): Promise<void> {
  await db.transaction(
    "rw",
    [
      db.workoutLogs,
      db.workoutTemplates,
      db.personalRecords,
      db.userSettings,
      db.favorites,
    ],
    async () => {
      await db.workoutLogs.clear();
      await db.workoutTemplates.clear();
      await db.personalRecords.clear();
      await db.userSettings.clear();
      await db.favorites.clear();
    }
  );
}

export function downloadJson(data: string, filename: string): void {
  const blob = new Blob([data], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
