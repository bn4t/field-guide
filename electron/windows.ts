import { BrowserWindow, nativeTheme, screen, type BrowserWindowConstructorOptions, type WebContents, type WebPreferences } from 'electron';

import { WINDOW_ARG_PREFIX, type WindowKind } from './ipc-channels';
import { fitToDisplays, type SizeLimits, type WindowStateStore } from './window-state';

export const DARK_BACKGROUND = '#15171c';
export const LIGHT_BACKGROUND = '#f6f8f9';

const MAIN_LIMITS: SizeLimits = { width: 1280, height: 800, minWidth: 1100, minHeight: 700 };
const HUD_LIMITS: SizeLimits = { width: 360, height: 560, minWidth: 320, minHeight: 420 };

export function backgroundColor(): string {
  return nativeTheme.shouldUseDarkColors ? DARK_BACKGROUND : LIGHT_BACKGROUND;
}

export interface WindowManagerOptions {
  preload: string;
  urlFor(kind: WindowKind): string;
  state: WindowStateStore;
  /** Never show windows (smoke test). */
  hidden?: boolean;
  /** Retry failed loads (dev server not up yet). */
  retryFailedLoads?: boolean;
  onHudChange(open: boolean): void;
}

export class WindowManager {
  private main: BrowserWindow | null = null;
  private hud: BrowserWindow | null = null;
  private expandedHeight: number | null = null;
  private readonly shown = new WeakSet<BrowserWindow>();

  constructor(private readonly options: WindowManagerOptions) {
    nativeTheme.on('updated', () => {
      for (const win of this.all()) win.setBackgroundColor(backgroundColor());
    });
  }

  get mainWindow(): BrowserWindow | null {
    return this.main && !this.main.isDestroyed() ? this.main : null;
  }

  get hudWindow(): BrowserWindow | null {
    return this.hud && !this.hud.isDestroyed() ? this.hud : null;
  }

  get hudOpen(): boolean {
    return this.hudWindow !== null;
  }

  all(): BrowserWindow[] {
    return [this.mainWindow, this.hudWindow].filter((w): w is BrowserWindow => w !== null);
  }

  kindOf(contents: WebContents): WindowKind | null {
    if (this.mainWindow?.webContents === contents) return 'main';
    if (this.hudWindow?.webContents === contents) return 'hud';
    return null;
  }

  ensureMain(): BrowserWindow {
    return this.mainWindow ?? this.createMain();
  }

  focusMain(): BrowserWindow {
    const win = this.ensureMain();
    this.reveal(win);
    return win;
  }

  openHud(): BrowserWindow {
    const existing = this.hudWindow;
    if (existing) {
      this.reveal(existing);
      return existing;
    }
    return this.createHud();
  }

  closeHud(): void {
    this.hudWindow?.close();
  }

  setHudHeight(height: number | null): void {
    const win = this.hudWindow;
    if (!win) return;
    const [width, current] = win.getSize();
    if (height === null) {
      if (this.expandedHeight === null) return;
      win.setMinimumSize(HUD_LIMITS.minWidth, HUD_LIMITS.minHeight);
      win.setSize(width, this.expandedHeight);
      this.expandedHeight = null;
    } else {
      this.expandedHeight ??= current;
      const pill = Math.max(48, Math.min(HUD_LIMITS.minHeight, Math.ceil(height * win.webContents.getZoomFactor())));
      win.setMinimumSize(HUD_LIMITS.minWidth, pill);
      win.setSize(width, pill);
    }
  }

  toggleHud(): void {
    if (this.hudOpen) this.closeHud();
    else this.openHud();
  }

  /** Send to every app window except `except` (the window that caused the change). */
  broadcast(channel: string, args: unknown[], except?: WebContents): void {
    for (const win of this.all()) {
      const contents = win.webContents;
      if (contents === except || contents.isDestroyed()) continue;
      contents.send(channel, ...args);
    }
  }

  /** Persist current geometry right now (called before quitting). */
  saveState(): void {
    for (const win of this.all()) this.remember(win);
    this.options.state.saveNow();
  }

  // ── creation ─────────────────────────────────────────────────────────────

  private createMain(): BrowserWindow {
    const saved = this.options.state.get('main');
    const isMac = process.platform === 'darwin';
    const options: BrowserWindowConstructorOptions = {
      ...fitToDisplays(saved, MAIN_LIMITS, this.workAreas()),
      minWidth: MAIN_LIMITS.minWidth,
      minHeight: MAIN_LIMITS.minHeight,
      show: false,
      title: 'Field Guide',
      backgroundColor: backgroundColor(),
      webPreferences: this.webPreferences('main'),
    };
    if (isMac) {
      options.titleBarStyle = 'hiddenInset';
      options.trafficLightPosition = { x: 16, y: 18 };
    }
    const win = new BrowserWindow(options);
    this.main = win;
    this.track(win, 'main', saved?.maximized === true);
    win.on('closed', () => {
      if (this.main === win) this.main = null;
    });
    this.load(win, 'main');
    return win;
  }

  private createHud(): BrowserWindow {
    const isMac = process.platform === 'darwin';
    const options: BrowserWindowConstructorOptions = {
      ...fitToDisplays(this.options.state.get('hud'), HUD_LIMITS, this.workAreas()),
      minWidth: HUD_LIMITS.minWidth,
      minHeight: HUD_LIMITS.minHeight,
      show: false,
      title: 'Field Guide HUD',
      alwaysOnTop: true,
      resizable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      backgroundColor: backgroundColor(),
      webPreferences: this.webPreferences('hud'),
    };
    if (isMac) {
      options.titleBarStyle = 'hiddenInset';
      options.trafficLightPosition = { x: 12, y: 12 };
    } else {
      options.frame = false;
    }
    const win = new BrowserWindow(options);
    win.setAlwaysOnTop(true, 'floating');
    if (isMac) {
      // skipTransformProcessType avoids the Dock icon / menu bar flicker Electron's
      // UIElement round-trip causes when visibleOnFullScreen is set.
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    }
    this.hud = win;
    this.track(win, 'hud', false);
    win.on('closed', () => {
      if (this.hud === win) {
        this.hud = null;
        this.expandedHeight = null;
        this.options.onHudChange(false);
      }
    });
    this.load(win, 'hud');
    this.options.onHudChange(true);
    return win;
  }

  private webPreferences(kind: WindowKind): WebPreferences {
    return {
      preload: this.options.preload,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      spellcheck: true,
      additionalArguments: [`${WINDOW_ARG_PREFIX}${kind}`],
    };
  }

  private load(win: BrowserWindow, kind: WindowKind): void {
    const url = this.options.urlFor(kind);
    let attempts = 0;
    win.webContents.on('did-fail-load', (_event, code, description, failedUrl, isMainFrame) => {
      if (!isMainFrame || code === -3 /* ERR_ABORTED: superseded navigation */) return;
      console.error(`[window:${kind}] failed to load ${failedUrl}: ${description} (${code})`);
      if (this.options.retryFailedLoads && attempts++ < 60) {
        setTimeout(() => {
          if (!win.isDestroyed()) win.loadURL(url).catch(() => undefined);
        }, 1000);
      }
    });
    win.loadURL(url).catch(() => undefined); // reported through did-fail-load
  }

  private track(win: BrowserWindow, kind: WindowKind, maximize: boolean): void {
    win.once('ready-to-show', () => {
      if (this.options.hidden || win.isDestroyed()) return;
      if (maximize) win.maximize();
      win.show();
      this.shown.add(win);
    });
    const remember = () => this.remember(win, kind);
    win.on('resize', remember);
    win.on('move', remember);
    win.on('close', () => {
      this.remember(win, kind);
      this.options.state.saveNow();
    });
  }

  private remember(win: BrowserWindow, kind: WindowKind = this.kindOf(win.webContents) ?? 'main'): void {
    if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    const bounds = win.getNormalBounds();
    if (kind === 'hud' && this.expandedHeight !== null) bounds.height = this.expandedHeight;
    this.options.state.update(kind, { ...bounds, maximized: win.isMaximized() });
  }

  private reveal(win: BrowserWindow): void {
    if (this.options.hidden) return;
    if (win.isMinimized()) win.restore();
    // A window still loading is shown by its ready-to-show handler.
    if (!this.shown.has(win) && win.webContents.isLoading()) return;
    win.show();
    win.focus();
    this.shown.add(win);
  }

  private workAreas() {
    return screen.getAllDisplays().map((d) => d.workArea);
  }
}
