import { Injectable, signal } from '@angular/core';
import { bridge } from './bridge';

type Listener = (key: string, value: string | null) => void;

/**
 * Synchronous key/value storage. In Electron every key is a JSON file in
 * ~/Documents/Field Guide Demo/data (loaded before boot, written atomically by the
 * main process); in a browser it falls back to localStorage.
 */
@Injectable({ providedIn: 'root' })
export class KvStore {
  private readonly mem = new Map<string, string>();
  private readonly listeners = new Set<Listener>();
  readonly native = bridge();
  private readonly unsaved = new Set<string>();
  readonly saveFailed = signal(false);

  constructor() {
    if (this.native) {
      for (const [k, v] of Object.entries(this.native.store.snapshot())) this.mem.set(k, v);
      this.native.store.onExternalChange((key, value) => this.external(key, value));
    } else {
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k !== null) this.mem.set(k, localStorage.getItem(k) ?? '');
        }
      } catch { /* storage blocked: keep an in-memory session */ }
      if (typeof window !== 'undefined') window.addEventListener('storage', e => {
        if (!e.key) return;
        if (!e.storageArea) { this.external(e.key, e.newValue); return; }
        // Browser tabs get one queued event per key. Read the current board together,
        // so a later input can't overwrite a journal update still waiting in that queue.
        const board = /^fg\.(?:state|journal|dice)\.(.+)$/.exec(e.key);
        const keys = board ? ['state', 'journal', 'dice'].map(k => `fg.${k}.${board[1]}`) : [e.key];
        for (const key of keys) {
          const latest = e.storageArea.getItem(key);
          if (this.get(key) !== latest && !this.unsaved.has(key)) this.external(key, latest);
        }
      });
    }
  }

  get location(): string { return this.native?.store.location ?? 'this browser’s local storage'; }

  get(key: string): string | null { return this.mem.get(key) ?? null; }

  json<T>(key: string): T | undefined {
    const raw = this.get(key);
    if (raw === null) return undefined;
    try { return JSON.parse(raw) as T; } catch { return undefined; }
  }

  set(key: string, value: string): void {
    if (this.mem.get(key) === value && !this.unsaved.has(key)) return;
    this.mem.set(key, value);
    if (this.native) { this.native.store.set(key, value); return; }
    this.writeBrowser(key, value);
  }

  setJson(key: string, value: unknown): void { this.set(key, JSON.stringify(value)); }

  remove(key: string): void {
    if (!this.mem.has(key) && !this.unsaved.has(key)) return;
    this.mem.delete(key);
    if (this.native) { this.native.store.remove(key); return; }
    this.writeBrowser(key, null);
  }

  private writeBrowser(key: string, value: string | null): void {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      this.unsaved.delete(key);
    } catch { this.unsaved.add(key); }
    this.saveFailed.set(this.unsaved.size > 0);
  }

  keys(prefix = ''): string[] { return [...this.mem.keys()].filter(k => k.startsWith(prefix)); }

  /** Everything, for export and legacy import. */
  all(prefix = ''): Record<string, string> {
    return Object.fromEntries([...this.mem].filter(([k]) => k.startsWith(prefix)));
  }

  /** Replace every key under `prefix` with `data`. */
  replace(prefix: string, data: Record<string, string>): void {
    for (const k of this.keys(prefix)) if (!(k in data)) this.remove(k);
    for (const [k, v] of Object.entries(data)) if (k.startsWith(prefix)) this.set(k, v);
  }

  /** Another window (or a backup restore) changed a key. */
  onExternal(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private external(key: string, value: string | null): void {
    if (this.unsaved.delete(key)) this.saveFailed.set(this.unsaved.size > 0);
    if (value === null) this.mem.delete(key); else this.mem.set(key, value);
    for (const l of this.listeners) l(key, value);
  }

  flush(): Promise<void> { return this.native?.store.flush() ?? Promise.resolve(); }
}
