import * as fs from 'node:fs';
import * as path from 'node:path';

import { atomicWriteFileSync } from './atomic-write';
import type { WindowKind } from './ipc-channels';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SavedWindow extends Rect {
  maximized?: boolean;
}

export interface WindowGeometry {
  width: number;
  height: number;
  /** Omitted when the saved position is off-screen: Electron then centres the window. */
  x?: number;
  y?: number;
}

export interface SizeLimits {
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
}

function isRect(value: unknown): value is SavedWindow {
  if (!value || typeof value !== 'object') return false;
  const r = value as Record<string, unknown>;
  return ['x', 'y', 'width', 'height'].every((k) => typeof r[k] === 'number' && Number.isFinite(r[k]));
}

function overlap(a: Rect, b: Rect): { w: number; h: number } {
  return {
    w: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
    h: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  };
}

/**
 * Turn a remembered rectangle into constructor geometry: sizes are clamped to the limits
 * and the largest display, and the position is kept only when enough of the window
 * (including its title bar strip) is still on a connected display.
 */
export function fitToDisplays(saved: SavedWindow | undefined, limits: SizeLimits, workAreas: Rect[]): WindowGeometry {
  const maxW = Math.max(limits.minWidth, ...workAreas.map((a) => a.width));
  const maxH = Math.max(limits.minHeight, ...workAreas.map((a) => a.height));
  const width = Math.round(Math.min(Math.max(saved?.width ?? limits.width, limits.minWidth), maxW));
  const height = Math.round(Math.min(Math.max(saved?.height ?? limits.height, limits.minHeight), maxH));
  if (!saved) return { width, height };

  const rect = { x: Math.round(saved.x), y: Math.round(saved.y), width, height };
  const titleStrip = { ...rect, height: Math.min(40, height) };
  const visible = workAreas.some((area) => {
    const body = overlap(rect, area);
    const strip = overlap(titleStrip, area);
    return body.w >= 100 && body.h >= 100 && strip.w >= 100 && strip.h >= 10;
  });
  return visible ? rect : { width, height };
}

interface StateFile {
  version: 1;
  windows: Partial<Record<WindowKind, SavedWindow>>;
}

/** Remembers window rectangles in a small JSON file, written synchronously and atomically. */
export class WindowStateStore {
  private state: StateFile = { version: 1, windows: {} };
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(readonly file: string) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<StateFile>;
      for (const kind of ['main', 'hud'] as const) {
        const saved = parsed.windows?.[kind];
        if (isRect(saved)) this.state.windows[kind] = saved;
      }
    } catch {
      // first run or unreadable: defaults
    }
  }

  get(kind: WindowKind): SavedWindow | undefined {
    return this.state.windows[kind];
  }

  /** Remember a rectangle and save shortly after (moves/resizes arrive in bursts). */
  update(kind: WindowKind, saved: SavedWindow): void {
    this.state.windows[kind] = saved;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.saveNow(), 400);
  }

  saveNow(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      atomicWriteFileSync(this.file, JSON.stringify(this.state, null, 2));
    } catch (err) {
      console.warn('[window-state] could not save', err);
    }
  }
}
