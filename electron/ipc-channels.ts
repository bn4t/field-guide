/**
 * IPC channel names shared by the main process and the preload.
 * Kept free of Node/Electron imports so the sandboxed preload can bundle it.
 */
export const Channels = {
  /** sendSync from the preload: returns {@link InitPayload}. */
  init: 'fg:init',

  storeSet: 'store:set',
  storeRemove: 'store:remove',
  storeFlush: 'store:flush',
  storeReveal: 'store:reveal',
  /** main -> renderer: (key, value | null). */
  storeChanged: 'store:changed',

  backupsList: 'backups:list',
  backupsSnapshotNow: 'backups:snapshot-now',
  backupsRestore: 'backups:restore',
  backupsExportFile: 'backups:export-file',
  backupsImportFile: 'backups:import-file',

  windowsOpenHud: 'windows:open-hud',
  windowsCloseHud: 'windows:close-hud',
  windowsHudHeight: 'windows:hud-height',
  windowsFocusMain: 'windows:focus-main',
  /** main -> renderer: (open: boolean). */
  windowsHudChanged: 'windows:hud-changed',

  /** main -> renderer: (command: MenuCommand). */
  menuCommand: 'menu:command',
} as const;

export type WindowKind = 'main' | 'hud';

/** Command-line switch appended through `webPreferences.additionalArguments`. */
export const WINDOW_ARG_PREFIX = '--field-guide-window=';

export interface InitPayload {
  data: Record<string, string>;
  hudOpen: boolean;
  location: string;
  version: string;
  platform: 'darwin' | 'win32' | 'linux';
}

/** Largest value the store accepts for a single key (UTF-16 code units). */
export const MAX_VALUE_LENGTH = 16 * 1024 * 1024;
/** Largest key the store accepts. Encoded file names must stay well under 255 bytes. */
export const MAX_KEY_LENGTH = 200;
