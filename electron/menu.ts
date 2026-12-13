import { app, Menu, type MenuItemConstructorOptions } from 'electron';

import type { MenuCommand } from '../src/app/platform/bridge';

export interface MenuActions {
  /** Deliver a command to the focused app window (or the main window). */
  send(command: MenuCommand): void;
  /** Undo/redo when no app renderer is focused (e.g. DevTools): fall back to the native role. */
  nativeEdit(action: 'undo' | 'redo'): boolean;
  focusMain(): void;
  openBackupsFolder(): void;
  showDevTools: boolean;
}

/** Order of the `CmdOrCtrl+1…9` destinations. */
export const GO_COMMANDS: readonly { command: MenuCommand; label: string }[] = [
  { command: 'go-play', label: 'Play' },
  { command: 'go-spells', label: 'Spells' },
  { command: 'go-checks', label: 'Checks' },
  { command: 'go-satchel', label: 'Satchel' },
  { command: 'go-companion', label: 'Companion' },
  { command: 'go-journal', label: 'Journal' },
  { command: 'go-sheet', label: 'Sheet' },
  { command: 'go-library', label: 'Saved games' },
  { command: 'go-wiki', label: 'Wiki' },
];

export function buildMenuTemplate(actions: MenuActions, isMac = process.platform === 'darwin'): MenuItemConstructorOptions[] {
  const cmd = (label: string, command: MenuCommand, accelerator?: string): MenuItemConstructorOptions => ({
    label,
    accelerator,
    click: () => actions.send(command),
  });
  const sep: MenuItemConstructorOptions = { type: 'separator' };

  const appMenu: MenuItemConstructorOptions = {
    label: app.name,
    submenu: [
      { role: 'about' },
      sep,
      { role: 'services' },
      sep,
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      sep,
      { role: 'quit' },
    ],
  };

  const fileMenu: MenuItemConstructorOptions = {
    label: 'File',
    submenu: [
      cmd('Import…', 'import', 'CmdOrCtrl+O'),
      cmd('Export…', 'export', 'CmdOrCtrl+Shift+E'),
      sep,
      cmd('Backups…', 'backups', 'CmdOrCtrl+Shift+B'),
      cmd('Show Data Folder', 'reveal-data'),
      sep,
      isMac ? { role: 'close' } : { role: 'quit' },
    ],
  };

  const editMenu: MenuItemConstructorOptions = {
    label: 'Edit',
    submenu: [
      // Not the native roles: the renderer receives the command and decides whether
      // the focused text field or the app's own history should handle it.
      {
        label: 'Undo',
        accelerator: 'CmdOrCtrl+Z',
        click: () => {
          if (!actions.nativeEdit('undo')) actions.send('undo');
        },
      },
      {
        label: 'Redo',
        accelerator: 'Shift+CmdOrCtrl+Z',
        click: () => {
          if (!actions.nativeEdit('redo')) actions.send('redo');
        },
      },
      sep,
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      ...(isMac ? [{ role: 'pasteAndMatchStyle' } as const] : []),
      { role: 'delete' },
      { role: 'selectAll' },
    ],
  };

  const viewMenu: MenuItemConstructorOptions = {
    label: 'View',
    submenu: [
      cmd('Command Palette…', 'palette', 'CmdOrCtrl+K'),
      cmd('Toggle HUD', 'hud', 'CmdOrCtrl+Shift+H'),
      sep,
      ...GO_COMMANDS.map(({ command, label }, i) => cmd(label, command, `CmdOrCtrl+${i + 1}`)),
      sep,
      cmd('Toggle Edit Mode', 'toggle-edit', 'CmdOrCtrl+E'),
      sep,
      ...(actions.showDevTools
        ? ([{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, sep] as MenuItemConstructorOptions[])
        : []),
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      sep,
      { role: 'togglefullscreen' },
    ],
  };

  const sessionMenu: MenuItemConstructorOptions = {
    label: 'Session',
    submenu: [cmd('Short Rest', 'short-rest'), cmd('Long Rest', 'long-rest'), sep, cmd('Advance Time…', 'advance-time')],
  };

  const windowMenu: MenuItemConstructorOptions = {
    label: 'Window',
    role: 'window',
    submenu: [
      { role: 'minimize' },
      { role: 'zoom' },
      sep,
      { label: 'Field Guide', click: () => actions.focusMain() },
      ...(isMac ? [sep, { role: 'front' } as const] : []),
    ],
  };

  const helpMenu: MenuItemConstructorOptions = {
    label: 'Help',
    role: 'help',
    submenu: [
      { label: 'Open Backups Folder', click: () => actions.openBackupsFolder() },
      ...(isMac ? [] : [sep, { label: 'About Field Guide', click: () => app.showAboutPanel() }]),
    ],
  };

  return [
    ...(isMac ? [appMenu] : []),
    fileMenu,
    editMenu,
    viewMenu,
    sessionMenu,
    windowMenu,
    helpMenu,
  ];
}

export function installMenu(actions: MenuActions): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(buildMenuTemplate(actions)));
}
