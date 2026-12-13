/**
 * Sandboxed preload: exposes `window.fieldGuide` (the FieldGuideBridge contract in
 * src/app/platform/bridge.ts). Only `contextBridge` and `ipcRenderer` are available
 * here; esbuild bundles this file and ./ipc-channels into one CommonJS file.
 */
import { contextBridge, ipcRenderer } from 'electron';

import type { FieldGuideBridge, MenuCommand, StoredBackup } from '../src/app/platform/bridge';
import { Channels, MAX_VALUE_LENGTH, WINDOW_ARG_PREFIX, type InitPayload, type WindowKind } from './ipc-channels';

// Synchronous on purpose: the renderer may call store.snapshot() while bootstrapping,
// before any async IPC could have answered.
const init = ipcRenderer.sendSync(Channels.init) as InitPayload | null;
if (!init) throw new Error('Field Guide: the main process refused to initialise this window');

const windowArg = process.argv.find((arg) => arg.startsWith(WINDOW_ARG_PREFIX));
const windowKind: WindowKind = windowArg?.slice(WINDOW_ARG_PREFIX.length) === 'hud' ? 'hud' : 'main';

/** Local mirror of the main-process store (a Map, so keys like "__proto__" are safe). */
const cache = new Map<string, string>(Object.entries(init.data));

type ChangeListener = (key: string, value: string | null) => void;
const changeListeners = new Set<ChangeListener>();
const hudListeners = new Set<(open: boolean) => void>();
const menuListeners = new Set<(command: MenuCommand) => void>();

function notify<A extends unknown[]>(listeners: Set<(...args: A) => void>, ...args: A): void {
  for (const listener of [...listeners]) {
    try {
      listener(...args);
    } catch (err) {
      console.error('[fieldGuide] listener failed', err);
    }
  }
}

function subscribe<L>(listeners: Set<L>, listener: L): () => void {
  if (typeof listener !== 'function') throw new TypeError('listener must be a function');
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function applyChange(key: string, value: string | null): void {
  if (value === null) cache.delete(key);
  else cache.set(key, value);
}

ipcRenderer.on(Channels.storeChanged, (_event, key: string, value: string | null) => {
  applyChange(key, value);
  notify(changeListeners, key, value);
});
ipcRenderer.on(Channels.windowsHudChanged, (_event, open: boolean) => notify(hudListeners, open));
ipcRenderer.on(Channels.menuCommand, (_event, command: MenuCommand) => notify(menuListeners, command));

function checkKey(key: unknown): asserts key is string {
  if (typeof key !== 'string' || key.length === 0) throw new TypeError('fieldGuide.store: key must be a non-empty string');
}

const bridge: FieldGuideBridge = {
  platform: init.platform,
  window: windowKind,
  version: init.version,

  store: {
    snapshot: () => Object.fromEntries(cache),
    set(key: string, value: string) {
      checkKey(key);
      if (typeof value !== 'string') throw new TypeError('fieldGuide.store.set: value must be a string');
      if (value.length > MAX_VALUE_LENGTH) throw new RangeError('fieldGuide.store.set: value is too large');
      if (cache.get(key) === value) return;
      cache.set(key, value);
      ipcRenderer.send(Channels.storeSet, key, value);
    },
    remove(key: string) {
      checkKey(key);
      if (!cache.has(key)) return;
      cache.delete(key);
      ipcRenderer.send(Channels.storeRemove, key);
    },
    flush: () => ipcRenderer.invoke(Channels.storeFlush) as Promise<void>,
    location: init.location,
    reveal: () => ipcRenderer.send(Channels.storeReveal),
    onExternalChange: (listener) => subscribe(changeListeners, listener),
  },

  backups: {
    list: () => ipcRenderer.invoke(Channels.backupsList) as Promise<StoredBackup[]>,
    snapshotNow: () => ipcRenderer.invoke(Channels.backupsSnapshotNow) as Promise<string>,
    async restore(name: string) {
      const data = (await ipcRenderer.invoke(Channels.backupsRestore, name)) as Record<string, string>;
      cache.clear();
      for (const [key, value] of Object.entries(data)) cache.set(key, value);
      return data;
    },
    exportFile: (suggestedName: string, contents: string) =>
      ipcRenderer.invoke(Channels.backupsExportFile, suggestedName, contents) as Promise<string | null>,
    importFile: () => ipcRenderer.invoke(Channels.backupsImportFile) as Promise<string | null>,
  },

  windows: {
    openHud: () => ipcRenderer.send(Channels.windowsOpenHud),
    closeHud: () => ipcRenderer.send(Channels.windowsCloseHud),
    setHudHeight: (height) => ipcRenderer.send(Channels.windowsHudHeight, height),
    focusMain: () => ipcRenderer.send(Channels.windowsFocusMain),
    onHudChange: (listener) => {
      listener(init.hudOpen);
      return subscribe(hudListeners, listener);
    },
  },

  onMenuCommand: (listener) => subscribe(menuListeners, listener),
};

contextBridge.exposeInMainWorld('fieldGuide', bridge);
