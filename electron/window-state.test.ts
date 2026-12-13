import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

import { fitToDisplays, WindowStateStore } from './window-state';

const limits = { width: 1280, height: 800, minWidth: 1100, minHeight: 700 };
const laptop = { x: 0, y: 25, width: 1512, height: 920 };
const external = { x: 1512, y: -200, width: 2560, height: 1415 };

describe('fitToDisplays', () => {
  it('uses the default size and lets Electron centre a first window', () => {
    expect(fitToDisplays(undefined, limits, [laptop])).toEqual({ width: 1280, height: 800 });
  });

  it('keeps a remembered on-screen position', () => {
    expect(fitToDisplays({ x: 1700, y: 0, width: 1400, height: 900 }, limits, [laptop, external])).toEqual({
      x: 1700,
      y: 0,
      width: 1400,
      height: 900,
    });
  });

  it('drops the position when the display it was on is gone', () => {
    expect(fitToDisplays({ x: 1700, y: 0, width: 1400, height: 900 }, limits, [laptop])).toEqual({
      width: 1400,
      height: 900,
    });
  });

  it('clamps sizes to the minimum and to the largest display', () => {
    expect(fitToDisplays({ x: 0, y: 25, width: 500, height: 300 }, limits, [laptop])).toMatchObject({
      width: 1100,
      height: 700,
    });
    expect(fitToDisplays({ x: 0, y: 25, width: 5000, height: 4000 }, limits, [laptop])).toMatchObject({
      width: 1512,
      height: 920,
    });
  });
});

describe('WindowStateStore', () => {
  it('saves and reloads rectangles, ignoring garbage', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-winstate-'));
    try {
      const file = path.join(dir, 'window-state.json');
      const state = new WindowStateStore(file);
      state.update('main', { x: 10, y: 20, width: 1300, height: 820, maximized: true });
      state.update('hud', { x: 1, y: 2, width: 360, height: 560 });
      state.saveNow();
      const again = new WindowStateStore(file);
      expect(again.get('main')).toEqual({ x: 10, y: 20, width: 1300, height: 820, maximized: true });
      expect(again.get('hud')).toEqual({ x: 1, y: 2, width: 360, height: 560 });

      fs.writeFileSync(file, '{"windows":{"main":{"x":"nope"}}}');
      expect(new WindowStateStore(file).get('main')).toBeUndefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
