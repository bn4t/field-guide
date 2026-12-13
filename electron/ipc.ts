import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';

import { atomicWriteFile } from './atomic-write';
import type { BackupManager } from './backups';
import { Channels, type InitPayload } from './ipc-channels';
import type { AppPaths } from './paths';
import type { UrlPolicy } from './security';
import type { FileStore } from './store';
import type { WindowManager } from './windows';

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_EXPORT_LENGTH = 64 * 1024 * 1024;

export interface IpcContext {
  store: FileStore;
  backups: BackupManager;
  windows: WindowManager;
  paths: AppPaths;
  policy: UrlPolicy;
}

type AnyEvent = IpcMainEvent | IpcMainInvokeEvent;

/** File name for the save dialog: no folders, no characters Finder/Explorer reject. */
export function safeExportName(suggested: unknown): string {
  const base = path.basename(typeof suggested === 'string' ? suggested : '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-');
  const trimmed = base.replace(/^\.+/, '').trim().slice(0, 120);
  return trimmed || 'field-guide-export.json';
}

export function registerIpc({ store, backups, windows, paths, policy }: IpcContext): void {
  /** Only the top frame of our own windows, showing our own content, may use the bridge. */
  const trusted = (event: AnyEvent): boolean => {
    if (windows.kindOf(event.sender) === null) return false;
    const frame = event.senderFrame;
    return !!frame && frame.parent === null && policy.isAppUrl(frame.url);
  };

  const on = (channel: string, handler: (event: IpcMainEvent, ...args: unknown[]) => void) =>
    ipcMain.on(channel, (event, ...args) => {
      if (!trusted(event)) return console.warn(`[ipc] ignored ${channel} from untrusted sender`);
      try {
        handler(event, ...args);
      } catch (err) {
        console.error(`[ipc] ${channel} failed`, err);
      }
    });

  const handle = <T>(channel: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<T> | T) =>
    ipcMain.handle(channel, (event, ...args) => {
      if (!trusted(event)) throw new Error('Untrusted sender');
      return handler(event, ...args);
    });

  const parentOf = (event: AnyEvent) => BrowserWindow.fromWebContents(event.sender) ?? undefined;

  // ── store ──────────────────────────────────────────────────────────────

  ipcMain.on(Channels.init, (event) => {
    if (!trusted(event)) {
      event.returnValue = null;
      return;
    }
    const payload: InitPayload = {
      data: store.snapshot(),
      hudOpen: windows.hudOpen,
      location: paths.dataDir,
      version: app.getVersion(),
      platform: process.platform as InitPayload['platform'],
    };
    event.returnValue = payload;
  });

  on(Channels.storeSet, (event, key, value) => {
    if (store.set(key as string, value as string)) {
      windows.broadcast(Channels.storeChanged, [key, value], event.sender);
    }
  });

  on(Channels.storeRemove, (event, key) => {
    if (store.remove(key as string)) {
      windows.broadcast(Channels.storeChanged, [key, null], event.sender);
    }
  });

  handle(Channels.storeFlush, () => store.flush());

  on(Channels.storeReveal, () => {
    void shell.openPath(paths.dataDir);
  });

  // ── backups ────────────────────────────────────────────────────────────

  handle(Channels.backupsList, () => backups.list());

  handle(Channels.backupsSnapshotNow, () => backups.snapshotNow());

  handle(Channels.backupsRestore, async (_event, name) => {
    const result = await backups.restore(name as string);
    // Every window, the requesting one included, sees each changed key.
    for (const change of result.changes) windows.broadcast(Channels.storeChanged, [change.key, change.value]);
    return result.data;
  });

  handle(Channels.backupsExportFile, async (event, suggestedName, contents) => {
    if (typeof contents !== 'string') throw new TypeError('contents must be a string');
    if (contents.length > MAX_EXPORT_LENGTH) throw new RangeError('Export is too large');
    const name = safeExportName(suggestedName);
    const ext = path.extname(name).slice(1).toLowerCase();
    const options: Electron.SaveDialogOptions = {
      title: 'Export',
      defaultPath: path.join(app.getPath('documents'), name),
      filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : [],
    };
    const parent = parentOf(event);
    const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    await atomicWriteFile(result.filePath, contents);
    return result.filePath;
  });

  handle(Channels.backupsImportFile, async (event) => {
    const options: Electron.OpenDialogOptions = {
      title: 'Import',
      defaultPath: app.getPath('documents'),
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    };
    const parent = parentOf(event);
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    const file = result.filePaths[0];
    if (result.canceled || !file) return null;
    const stat = await fsp.stat(file);
    if (!stat.isFile()) throw new Error('Not a file');
    if (stat.size > MAX_IMPORT_BYTES) throw new Error('The file is larger than 5 MB and was not imported.');
    return (await fsp.readFile(file, 'utf8')).replace(/^﻿/, '');
  });

  // ── windows ────────────────────────────────────────────────────────────

  on(Channels.windowsOpenHud, () => windows.openHud());
  on(Channels.windowsCloseHud, () => windows.closeHud());
  on(Channels.windowsHudHeight, (event, height) => {
    if (windows.kindOf(event.sender) !== 'hud') return;
    if (height === null || (typeof height === 'number' && Number.isFinite(height))) windows.setHudHeight(height);
  });
  on(Channels.windowsFocusMain, () => windows.focusMain());
}
