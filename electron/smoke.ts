import type { BrowserWindow, WebContents } from 'electron';
import * as fs from 'node:fs';

import { Channels } from './ipc-channels';
import type { FileStore } from './store';
import type { WindowManager } from './windows';

/**
 * FIELD_GUIDE_SMOKE=1: drive the real windows once; main.ts then quits through the normal
 * before-quit flush and exits 0 (pass) / 1 (fail) / 2 (timeout). Runs against a throwaway
 * data folder (see main.ts) and never shows a window.
 */

export interface SmokeContext {
  windows: WindowManager;
  store: FileStore;
  /** CSP violations reported on any renderer console. */
  cspViolations: string[];
  consoleErrors: string[];
  expectAppProtocol: boolean;
}

const MAIN_PROBE = `(async () => {
  const fg = window.fieldGuide;
  const out = { bridgeType: typeof fg };
  if (!fg) return out;
  out.window = fg.window;
  out.platform = fg.platform;
  out.version = fg.version;
  out.location = fg.store.location;
  out.href = location.href;
  out.nodeGlobals = [typeof require, typeof process, typeof module].join(',');
  const stylesheets = [...document.querySelectorAll('link[rel=stylesheet]')];
  out.stylesReady = stylesheets.length > 0 && stylesheets.every(
    (link) => link.sheet && !link.sheet.disabled && (!link.media || matchMedia(link.media).matches)
  );
  const events = [];
  window.__fieldGuideSmokeEvents = events;
  fg.store.onExternalChange((key, value) => events.push(['store', key, value]));
  fg.windows.onHudChange((open) => events.push(['hud', open]));
  const value = JSON.stringify({ smoke: true, at: Date.now() });
  fg.store.set('fg.smoke.main', value);
  out.snapshotEcho = fg.store.snapshot()['fg.smoke.main'] === value;
  await fg.store.flush();
  out.written = value;
  const probe = async (p) => {
    const r = await fetch(p);
    return [r.status, r.headers.get('content-type')];
  };
  out.fetches = {
    // A bundled font, found through the stylesheet the app loaded.
    font: await (async () => {
      const href = document.querySelector('link[rel=stylesheet]')?.getAttribute('href') ?? '';
      const css = href ? await (await fetch(href)).text() : '';
      // No regex here: this script lives in a template literal, which would eat the escapes.
      const end = css.indexOf('.woff2');
      const start = end < 0 ? -1 : css.lastIndexOf('media/', end);
      return start >= 0 ? probe('/' + css.slice(start, end + 6)) : [0, 'no woff2 in stylesheet'];
    })(),
    art: await probe('/art/artificer.svg'),
    deepRoute: await probe('/spells/fireball'),
    missingAsset: await probe('/does-not-exist.js'),
  };
  out.windowOpenBlocked = window.open('about:blank') === null;
  out.backup = await fg.backups.snapshotNow();
  out.backupListed = (await fg.backups.list()).some((b) => b.name === out.backup);
  return out;
})()`;

const HUD_PROBE = `(async () => {
  const fg = window.fieldGuide;
  const out = { bridgeType: typeof fg, window: fg?.window, search: location.search,
    seesMainKey: fg?.store.snapshot()['fg.smoke.main'] !== undefined };
  fg.store.set('fg.smoke.hud', JSON.stringify({ from: 'hud' }));
  await fg.store.flush();
  return out;
})()`;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function loaded(contents: WebContents): Promise<void> {
  if (!contents.isLoading()) return Promise.resolve();
  return new Promise((resolve) => contents.once('did-finish-load', () => resolve()));
}

async function waitFor<T>(get: () => T | null | undefined, timeoutMs = 10_000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = get();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition');
    await sleep(50);
  }
}

const ready = async (window: WebContents, selector: string, text = '') => {
  const probe = `document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(text)})`;
  for (let i = 0; i < 80; i++) {
    if (await window.executeJavaScript(probe)) return;
    await sleep(50);
  }
  throw new Error(`Waiting for ${selector} ${text}`);
};
const click = (window: WebContents, selector: string) =>
  window.executeJavaScript(`document.querySelector(${JSON.stringify(selector)}).click()`);

/** The first keystroke after J must go to Notes, even before the next frame. */
async function explore(main: WebContents, hud: WebContents): Promise<boolean> {
  main.send(Channels.menuCommand, 'go-play');
  await ready(main, '.skill-strip');
  await click(main, '.skill-strip button[aria-label*="Investigation"]');
  await ready(main, '.skill-total', 'Investigation');
  const focused = await main.executeJavaScript(`(() => {
    document.querySelector('.table-actions button').focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
    return document.activeElement.matches('.notes-dlg textarea');
  })()`);
  await ready(hud, '.hud-q input');
  await hud.executeJavaScript(`{
    const input = document.querySelector('.hud-q input');
    input.value = 'note Trapped east door';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  }`);
  await ready(main, '.pad-recent', 'Trapped east door');
  await click(main, '.notes-dlg .foot .pri');
  await ready(main, '.skill-total', 'Investigation');
  return focused;
}

/** Exercise a complete turn across the real preload bridges using the throwaway demo. */
async function playTurn(main: WebContents, hud: WebContents): Promise<boolean> {
  const faces = async (value: string) => {
    await ready(main, '#fg-phys');
    await main.executeJavaScript(`{
      const field = document.querySelector('#fg-phys');
      field.value = ${JSON.stringify(value)};
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.form.requestSubmit();
    }`);
  };

  main.send(Channels.menuCommand, 'go-play');
  await ready(hud, '.hud-turn button', 'Start combat');
  await click(hud, '.hud-turn button');
  await ready(hud, '.hud-turn button', 'Start turn');
  await click(hud, '.hud-turn button');
  await ready(main, '.opt .opt-h', 'Fire Bolt');
  await click(main, '[aria-label="Physical dice"]');
  await click(main, '.opt .btn.pri');
  await faces('20');
  await ready(hud, '.hud-roll-toast', 'Fire Bolt');
  await ready(main, '.resolving .btn.pri', 'Crit');
  await click(main, '.resolving .btn.pri');
  await ready(main, '#fg-phys');
  await hud.executeJavaScript(`{
    const input = document.querySelector('.hud-q input');
    input.value = '-4';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  }`);
  await ready(main, '.hp-big, .status-toggle', '55');
  await faces('1 2 3 4 5 6');
  await ready(hud, '.hud-roll-toast', '21');
  await ready(main, '.strike-roll.damage strong', '21');
  return main.executeJavaScript(`document.querySelector('.strike-roll strong')?.textContent === '27'`);
}

export async function runSmokeTest(ctx: SmokeContext): Promise<{ passed: number; failed: number }> {
  const checks: [string, boolean][] = [];
  const check = (name: string, ok: unknown) => checks.push([name, !!ok]);
  const report: Record<string, unknown> = {};

  const main = ctx.windows.ensureMain();
  await loaded(main.webContents);
  const m = (await main.webContents.executeJavaScript(MAIN_PROBE)) as Record<string, any>;
  report['main'] = m;

  check('window.fieldGuide is an object', m['bridgeType'] === 'object');
  check('bridge.window is "main"', m['window'] === 'main');
  check('renderer has no Node globals', m['nodeGlobals'] === 'undefined,undefined,undefined');
  if (ctx.expectAppProtocol) {
    check('main window served from app://field-guide/', String(m['href']).startsWith('app://field-guide/'));
    check('bundled stylesheets loaded and active', m['stylesReady'] === true);
    check('bundled font served as font/woff2', m['fetches']?.font?.[0] === 200 && m['fetches'].font[1] === 'font/woff2');
    check('class icon served as SVG', m['fetches']?.art?.[0] === 200 && String(m['fetches'].art[1]).startsWith('image/svg+xml'));
    check('deep route falls back to index.html', m['fetches']?.deepRoute?.[0] === 200 && String(m['fetches'].deepRoute[1]).startsWith('text/html'));
    check('missing asset is 404', m['fetches']?.missingAsset?.[0] === 404);
  }
  check('snapshot() reflects set() synchronously', m['snapshotEcho']);
  check('window.open is blocked', m['windowOpenBlocked']);

  if (process.env['FIELD_GUIDE_SMOKE_WIKI'] === '1') {
    main.webContents.send(Channels.menuCommand, 'palette');
    const result = await main.webContents.executeJavaScript(`(async () => {
      const wait = async selector => {
        for (let i = 0; i < 200; i++) {
          const el = document.querySelector(selector);
          if (el) return el;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw Error('Wiki smoke test timed out on ' + selector);
      };
      const input = await wait('#pal-q');
      const edition = await wait('.pal-foot select');
      edition.value = '2024';
      edition.dispatchEvent(new Event('change', { bubbles: true }));
      input.value = 'Fireball';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const preview = await wait('.wiki-preview');
      if (!preview.textContent.includes('8d6')) return false;
      if ([...document.querySelectorAll('.pal-it b')].filter(b => b.textContent === 'Fireball').length !== 1) return false;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      const heading = await wait('fg-wiki article h2');
      if (heading.textContent !== 'Fireball' || !document.querySelector('fg-wiki article small').textContent.includes('2024')) return false;
      if (!document.querySelector('fg-wiki .facts').textContent.includes('150 feet')) return false;
      const version = await wait('fg-wiki article select');
      version.selectedIndex = 0;
      version.dispatchEvent(new Event('change', { bubbles: true }));
      await wait('fg-wiki article option:first-child:checked');
      for (let i = 0; i < 40; i++) {
        if (document.querySelector('fg-wiki article small').textContent.includes('2014')) return true;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      return false;
    })()`);
    check('offline wiki previews Fireball and opens the selected edition from the palette', result);
  }

  const file = ctx.store.fileFor('fg.smoke.main');
  const onDisk = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  report['diskFile'] = file;
  check('set()+flush() wrote the raw value to disk', onDisk !== null && onDisk === m['written']);
  check('snapshotNow() file is listed', m['backupListed']);

  // HUD: opened from the renderer through the bridge.
  await main.webContents.executeJavaScript('window.fieldGuide.windows.openHud()');
  const hud: BrowserWindow = await waitFor(() => ctx.windows.hudWindow);
  await loaded(hud.webContents);
  const h = (await hud.webContents.executeJavaScript(HUD_PROBE)) as Record<string, any>;
  report['hud'] = h;
  check('HUD bridge.window is "hud"', h['window'] === 'hud');
  check('HUD URL carries ?window=hud', String(h['search']).includes('window=hud'));
  check('HUD sees keys written by main', h['seesMainKey']);
  await sleep(200);

  await main.webContents.executeJavaScript('window.fieldGuide.windows.closeHud()');
  await waitFor(() => (ctx.windows.hudWindow === null ? true : null));
  await sleep(200);

  // Restore the snapshot taken before the HUD wrote its key: that key must disappear.
  const restored = (await main.webContents.executeJavaScript(
    `window.fieldGuide.backups.restore(${JSON.stringify(m['backup'])})`,
  )) as Record<string, string>;
  await sleep(200);
  check('restore() returns the snapshot data', restored['fg.smoke.main'] === m['written'] && !('fg.smoke.hud' in restored));
  check('restore() removed the newer key from disk', !fs.existsSync(ctx.store.fileFor('fg.smoke.hud')));

  const events = (await main.webContents.executeJavaScript('window.__fieldGuideSmokeEvents')) as unknown[][];
  report['mainEvents'] = events;
  const has = (...expected: unknown[]) =>
    events.some((e) => expected.every((x, i) => x === undefined || e[i] === x));
  check('main received HUD write via onExternalChange', has('store', 'fg.smoke.hud', undefined) && events.some((e) => e[1] === 'fg.smoke.hud' && e[2] !== null));
  check('main received onHudChange(true)', has('hud', true));
  check('main received onHudChange(false)', has('hud', false));
  check('main received restore removal broadcast', has('store', 'fg.smoke.hud', null));

  // Leave both windows open for ordinary Quit, or exercise closing the last window.
  const secondHud = ctx.windows.openHud();
  await loaded(secondHud.webContents);
  if (process.env['FIELD_GUIDE_SMOKE_PLAY'] === '1') {
    check('Notes takes focus immediately and receives a HUD clue during Investigation', await explore(main.webContents, secondHud.webContents));
    check('HUD damage preserves the main attack and both windows share the critical roll', await playTurn(main.webContents, secondHud.webContents));
  }
  if (process.env['FIELD_GUIDE_SMOKE_CLOSE'] === '1') {
    main.close();
    await waitFor(() => ctx.windows.mainWindow === null ? true : null);
    check('closing the main window keeps the HUD alive', ctx.windows.hudOpen);
    await loaded(ctx.windows.ensureMain().webContents);
    ctx.windows.closeHud();
    await waitFor(() => ctx.windows.hudOpen ? null : true);
  }
  check('no CSP violations', ctx.cspViolations.length === 0);
  report['cspViolations'] = ctx.cspViolations;
  report['consoleErrors'] = ctx.consoleErrors;

  for (const [name, ok] of checks) console.log(`[smoke] ${ok ? 'ok  ' : 'FAIL'} ${name}`);
  console.log(`[smoke] report ${JSON.stringify(report)}`);
  return { passed: checks.filter(([, ok]) => ok).length, failed: checks.filter(([, ok]) => !ok).length };
}
