/**
 * Field Guide — Electron main process.
 *
 * Env:
 *   FIELD_GUIDE_DEV_URL   load this loopback URL (e.g. http://127.0.0.1:4200) instead of the
 *                         built renderer; unpackaged builds only.
 *   FIELD_GUIDE_DATA_DIR  data folder (default ~/Documents/Field Guide Demo/data); backups and
 *                         window-state.json live in its parent folder.
 *   FIELD_GUIDE_RENDERER_DIR  Angular build to serve (default: <app>/dist/field-guide/browser).
 *   FIELD_GUIDE_SMOKE=1   run the self-test in hidden windows against a temp folder and exit.
 *   FIELD_GUIDE_DEVTOOLS=1  show reload/devtools menu items in a packaged build.
 */
import { app, BrowserWindow, protocol, shell, webContents } from 'electron';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { BackupManager } from './backups';
import { Channels, type WindowKind } from './ipc-channels';
import { registerIpc } from './ipc';
import { installMenu } from './menu';
import { resolveAppPaths } from './paths';
import { APP_ORIGIN, APP_SCHEME, createAppRequestHandler } from './protocol';
import { hardenWebContents, parseDevUrl, UrlPolicy } from './security';
import { runSmokeTest } from './smoke';
import { FileStore } from './store';
import { WindowManager } from './windows';
import { WindowStateStore } from './window-state';

const SMOKE = process.env['FIELD_GUIDE_SMOKE'] === '1';

// Must happen before anything reads userData (single-instance lock, Chromium profile).
app.setName('Field Guide');

let smokeTempRoot: string | null = null;
if (SMOKE && !process.env['FIELD_GUIDE_DATA_DIR']) {
  smokeTempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'field-guide-smoke-'));
  process.env['FIELD_GUIDE_DATA_DIR'] = path.join(smokeTempRoot, 'data');
}
const paths = resolveAppPaths(app.getPath('documents'));
if (SMOKE) app.setPath('userData', path.join(paths.root, 'electron-user-data'));

// Registered before `ready`. No allowServiceWorkers: Angular's ngsw cannot register here.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, codeCache: true },
  },
]);
app.enableSandbox();

function main(): void {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  const isDev = !app.isPackaged;
  let devUrl: URL | null = null;
  try {
    devUrl = isDev ? parseDevUrl(process.env['FIELD_GUIDE_DEV_URL']) : null;
  } catch (err) {
    console.error(`[main] ${err instanceof Error ? err.message : String(err)}`);
    app.exit(1);
    return;
  }
  const rendererRoot = path.resolve(
    process.env['FIELD_GUIDE_RENDERER_DIR'] ?? path.join(__dirname, '..', 'dist', 'field-guide', 'browser'),
  );
  const policy = new UrlPolicy(devUrl ? devUrl.origin : null);

  const store = FileStore.open(paths.dataDir);
  const backups = new BackupManager(paths.backupsDir, store);

  const urlFor = (kind: WindowKind): string => {
    const base = devUrl ? new URL('/', devUrl) : new URL(`${APP_ORIGIN}/`);
    if (kind === 'hud') base.searchParams.set('window', 'hud');
    return base.toString();
  };

  const cspViolations: string[] = [];
  const consoleErrors: string[] = [];

  let windows!: WindowManager;

  app.setAboutPanelOptions({
    applicationName: 'Field Guide',
    applicationVersion: app.getVersion(),
    version: `Electron ${process.versions.electron}`,
    credits: 'A D&D character companion.',
  });

  let quitState: 'running' | 'flushing' | 'ready' = 'running';
  const revealMain = () => { if (quitState === 'running') windows?.focusMain(); };
  app.on('second-instance', revealMain);
  app.on('activate', revealMain);
  // The HUD can run alone. Once the last window closes there is no background work.
  app.on('window-all-closed', () => {
    if (quitState === 'running') app.quit();
  });

  // Flush pending writes before quitting: hold the first before-quit, then quit for real.
  app.on('before-quit', (event) => {
    if (quitState === 'ready') return;
    event.preventDefault();
    if (quitState === 'flushing') return;
    quitState = 'flushing';
    windows?.saveState();
    backups.stop();
    let timer: NodeJS.Timeout;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Save timed out')), 5000);
    });
    Promise.race([store.flush(), timeout])
      .catch((err) => console.error('[main] flush before quit failed', err))
      .finally(() => {
        clearTimeout(timer);
        // Even an empty flush can resolve inside the cancelled native quit event.
        setImmediate(() => {
          quitState = 'ready';
          app.quit();
        });
      });
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => app.quit());

  app.on('web-contents-created', (_event, contents) => {
    contents.on('console-message', (details) => {
      const { level, message, sourceId, lineNumber } = details;
      // Chromium: "Executing inline script violates the following Content Security Policy
      // directive …" (older: "Refused to … Content Security Policy directive …").
      if (/Content Security Policy directive/i.test(message) && !message.startsWith('Electron Security Warning')) {
        cspViolations.push(message);
      }
      if (level === 'error') consoleErrors.push(message);
      if (isDev && (level === 'error' || level === 'warning')) {
        console.log(`[renderer ${level}] ${message} (${sourceId}:${lineNumber})`);
      }
    });
    contents.on('render-process-gone', (_e, details) => console.error('[main] renderer gone', details));
  });

  app.whenReady().then(async () => {
    protocol.handle(APP_SCHEME, createAppRequestHandler({ root: rendererRoot }));
    hardenWebContents(policy);

    if (!devUrl && !fs.existsSync(path.join(rendererRoot, 'index.html'))) {
      console.error(`[main] renderer build not found at ${rendererRoot} — run "npx ng build" first`);
    }

    windows = new WindowManager({
      preload: path.join(__dirname, 'preload.cjs'),
      urlFor,
      state: new WindowStateStore(paths.windowStateFile),
      hidden: SMOKE,
      retryFailedLoads: devUrl !== null,
      onHudChange: (open) => windows.broadcast(Channels.windowsHudChanged, [open]),
    });

    registerIpc({ store, backups, windows, paths, policy });

    installMenu({
      showDevTools: isDev || process.env['FIELD_GUIDE_DEVTOOLS'] === '1',
      send: (command) => {
        const focused = BrowserWindow.getFocusedWindow();
        const target = focused && windows.kindOf(focused.webContents) ? focused : windows.focusMain();
        const deliver = () => target.webContents.send(Channels.menuCommand, command);
        if (target.webContents.isLoading()) target.webContents.once('did-finish-load', deliver);
        else deliver();
      },
      nativeEdit: (action) => {
        // DevTools (or any non-app webContents) keeps the native text undo/redo.
        const focused = webContents.getFocusedWebContents();
        if (!focused || windows.kindOf(focused) !== null) return false;
        if (action === 'undo') focused.undo();
        else focused.redo();
        return true;
      },
      focusMain: () => windows.focusMain(),
      openBackupsFolder: () => {
        fs.mkdirSync(paths.backupsDir, { recursive: true });
        void shell.openPath(paths.backupsDir);
      },
    });

    windows.ensureMain();

    backups
      .snapshotIfChanged()
      .then((name) => name && console.log(`[backups] startup snapshot ${name}`))
      .catch((err) => console.error('[backups] startup snapshot failed', err));
    backups.start();

    console.log(`[main] data: ${paths.dataDir}`);
    console.log(`[main] renderer: ${devUrl ? devUrl.toString() : rendererRoot}`);
    if (store.quarantined.length) console.warn(`[main] quarantined ${store.quarantined.length} unreadable file(s)`);

    if (SMOKE) {
      const timer = setTimeout(() => {
        console.error('[smoke] FAIL (timeout)');
        app.exit(2);
      }, 30_000);
      let result = { passed: 0, failed: 1 };
      try {
        result = await runSmokeTest({ windows, store, cspViolations, consoleErrors, expectAppProtocol: !devUrl });
      } catch (err) {
        console.error('[smoke] FAIL', err);
      }
      // Leave a write pending and quit normally: before-quit has to flush it to disk.
      store.set('fg.smoke.quit', JSON.stringify({ at: Date.now() }));
      app.once('will-quit', () => {
        clearTimeout(timer);
        const flushed = fs.existsSync(store.fileFor('fg.smoke.quit'));
        console.log(`[smoke] ${flushed ? 'ok  ' : 'FAIL'} pending write flushed by before-quit`);
        const failed = result.failed + (flushed ? 0 : 1);
        console.log(`[smoke] ${failed === 0 ? 'PASS' : `FAIL (${failed} of ${result.passed + result.failed + 1})`}`);
        if (failed === 0 && smokeTempRoot) fs.rmSync(smokeTempRoot, { recursive: true, force: true });
        else console.log(`[smoke] data kept at ${paths.root}`);
        if (failed) app.exit(1);
      });
      if (process.env['FIELD_GUIDE_SMOKE_CLOSE'] === '1') windows.mainWindow?.close();
      else app.quit();
    }
  });
}

main();
