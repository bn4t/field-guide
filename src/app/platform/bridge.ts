/**
 * Contract between the Angular renderer and the Electron preload script.
 *
 * The preload exposes exactly this object as `window.fieldGuide` through
 * contextBridge. In a plain browser (dev server, tests) it is undefined and
 * the renderer falls back to localStorage.
 *
 * Keep this file free of imports: electron/preload.ts mirrors these types.
 */

export interface StoredBackup {
  /** File name inside the backups folder, e.g. "2026-11-15T19-04-00.json". */
  name: string;
  /** ISO timestamp the snapshot was written. */
  createdAt: string;
  /** Size in bytes. */
  size: number;
}

export interface FieldGuideBridge {
  readonly platform: 'darwin' | 'win32' | 'linux';
  /** Which window this renderer lives in. */
  readonly window: 'main' | 'hud';
  readonly version: string;

  store: {
    /** Every stored key and its raw string value. Loaded synchronously by the preload before the app boots. */
    snapshot(): Record<string, string>;
    /** Fire-and-forget write. The main process writes `<dataDir>/<key>.json` atomically (temp file + rename). */
    set(key: string, value: string): void;
    remove(key: string): void;
    /** Resolves once every pending write is on disk. */
    flush(): Promise<void>;
    /** Absolute path of the data folder, for display. */
    readonly location: string;
    /** Reveal the data folder in Finder / Explorer. */
    reveal(): void;
    /** Another window changed a key (value null = removed). Returns an unsubscribe function. */
    onExternalChange(listener: (key: string, value: string | null) => void): () => void;
  };

  backups: {
    /** Newest first. */
    list(): Promise<StoredBackup[]>;
    /** Write a snapshot of every key into the backups folder now; resolves with its name. */
    snapshotNow(): Promise<string>;
    /** Replace all stored keys with those in the named snapshot (a snapshot of the current data is written first). Resolves with the restored key/value map. */
    restore(name: string): Promise<Record<string, string>>;
    /** Show a save dialog and write `contents` there. Resolves with the chosen path, or null when cancelled. */
    exportFile(suggestedName: string, contents: string): Promise<string | null>;
    /** Show an open dialog for a .json file and resolve with its text, or null when cancelled. Files over 5 MB are rejected. */
    importFile(): Promise<string | null>;
  };

  windows: {
    /** Open the compact always-on-top HUD window, or focus it if open. */
    openHud(): void;
    closeHud(): void;
    /** Fit the collapsed HUD to its contents, or restore its expanded height with null. */
    setHudHeight(height: number | null): void;
    /** Bring the main window to the front (used by the HUD's "open full app" button). */
    focusMain(): void;
    /** HUD opened or closed. Returns an unsubscribe function. */
    onHudChange(listener: (open: boolean) => void): () => void;
  };

  /** Commands from the native application menu, e.g. "undo", "redo", "palette", "hud", "export", "import", "settings". */
  onMenuCommand(listener: (command: MenuCommand) => void): () => void;
}

export type MenuCommand =
  | 'undo' | 'redo' | 'palette' | 'hud' | 'export' | 'import' | 'backups' | 'reveal-data'
  | 'go-play' | 'go-spells' | 'go-checks' | 'go-satchel' | 'go-companion' | 'go-journal' | 'go-sheet' | 'go-library' | 'go-wiki'
  | 'toggle-edit' | 'short-rest' | 'long-rest' | 'advance-time';

declare global {
  interface Window {
    fieldGuide?: FieldGuideBridge;
  }
}

export function bridge(): FieldGuideBridge | undefined {
  return typeof window === 'undefined' ? undefined : window.fieldGuide;
}
