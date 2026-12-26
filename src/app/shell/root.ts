import { ApplicationRef, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Game, Overlay, SCREENS, Screen } from '../game/game';
import { MenuCommand } from '../platform/bridge';
import { Icon, typing } from '../ui/ui';
import { Titlebar } from './titlebar';
import { Sidebar } from './sidebar';
import { Inspector } from './inspector';
import { DiceTray } from './dice-tray';
import { Toasts } from './toasts';
import { PlayScreen } from '../screens/play';
import { SpellsScreen } from '../screens/spells';
import { ChecksScreen } from '../screens/checks';
import { SatchelScreen } from '../screens/satchel';
import { CompanionScreen } from '../screens/companion';
import { JournalScreen } from '../screens/journal';
import { SheetScreen } from '../screens/sheet';
import { WikiScreen } from '../screens/wiki';
import { LibraryScreen } from '../screens/library';
import { AttackSheet } from '../overlays/attack';
import { SessionDialog } from '../overlays/session';
import { Palette } from '../overlays/palette';
import { NotesDialog } from '../overlays/notes';
import { RestDialog } from '../overlays/rest';
import { TimeDialog } from '../overlays/time';
import { ConditionDialog } from '../overlays/condition';
import { BackupsDialog } from '../overlays/backups';
import { EffectDialog } from '../overlays/effect';
import { CannonDialog } from '../overlays/cannon';
import { Hud } from '../hud/hud';

const GO: Partial<Record<MenuCommand, Screen>> = {
  'go-play': 'play', 'go-spells': 'spells', 'go-checks': 'checks', 'go-satchel': 'satchel',
  'go-companion': 'companion', 'go-journal': 'journal', 'go-sheet': 'sheet', 'go-library': 'library', 'go-wiki': 'wiki',
};

@Component({
  selector: 'fg-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Icon, Titlebar, Sidebar, Inspector, DiceTray, Toasts,
    PlayScreen, SpellsScreen, ChecksScreen, SatchelScreen, CompanionScreen, JournalScreen, SheetScreen, LibraryScreen, WikiScreen,
    AttackSheet, Palette, SessionDialog, NotesDialog, RestDialog, TimeDialog, ConditionDialog, BackupsDialog, EffectDialog, CannonDialog, Hud,
  ],
  host: {
    class: 'app',
    '[class.hudwin]': 'hud',
    '[attr.data-skin]': 'game.skin()',
    '[attr.data-char]': 'game.def().id',
    '[attr.data-platform]': 'game.platform',
    '[attr.data-sidebar]': 'game.settings().sidebar ? "on" : "off"',
    '[attr.data-edit]': 'game.edit() ? "on" : "off"',
    '[style]': 'accent()',
    '(document:keydown)': 'onKey($event)',
  },
  template: `
    @if (hud) {
      <fg-hud />
    } @else {
      <div class="win">
        <header fg-titlebar [compactNav]="compactNav()" [statusButton]="!pinnedStatus()" (openNav)="showDrawer('nav')" (openStatus)="showDrawer('status')" [attr.inert]="modal() ? '' : null"></header>
        <div class="body" [class.full-board]="!pinnedStatus()" [class.no-nav]="compactNav() || !game.settings().sidebar">
          @if (!compactNav() && game.settings().sidebar) {
            <aside fg-sidebar [attr.inert]="modal() ? '' : null"></aside>
          }
          <main class="center">
            @if (game.screen() === 'library') {
              <section fg-library [attr.inert]="modal() ? '' : null"></section>
            } @else {
              <div class="screen-host" [attr.inert]="modal() ? '' : null">
                @for (revision of [game.boardRevision()]; track revision) {
                  <div class="board-host" [hidden]="game.screen() === 'wiki'">
                    @switch (game.board()) {
                      @case ('spells') { <div fg-spells></div> }
                      @case ('checks') { <div fg-checks></div> }
                      @case ('satchel') { <div fg-satchel></div> }
                      @case ('companion') { <div fg-companion></div> }
                      @case ('journal') { <div fg-journal></div> }
                      @case ('sheet') { <div fg-sheet></div> }
                      @default { <div fg-play></div> }
                    }
                  </div>
                  @if (game.screen() === 'wiki') { <fg-wiki /> }
                }
              </div>
            }
            @if (game.screen() !== 'library' || game.pendingPhysical()) {
              <div fg-dice-tray [attr.inert]="modal() && !game.pendingPhysical() ? '' : null"></div>
            }
            @if (game.overlay()?.kind === 'attack') { <fg-attack [attr.inert]="game.pendingPhysical() ? '' : null" /> }
          </main>
          @for (revision of [game.boardRevision()]; track revision) {
            @if (pinnedStatus()) { <aside fg-inspector [attr.inert]="modal() ? '' : null"></aside> }
          }
          @if (compactNav() || !game.settings().sidebar) { <fg-toasts [attr.inert]="modal() ? '' : null" /> }
          @switch (game.overlay()?.kind) {
            @case ('new-session') { <fg-session-dialog /> }
            @case ('end-session') { <fg-session-dialog /> }
            @case ('palette') { <fg-palette /> }
            @case ('notes') { <fg-notes /> }
            @case ('rest') { <fg-rest [attr.inert]="game.pendingPhysical() ? '' : null" /> }
            @case ('time') { <fg-time [attr.inert]="game.pendingPhysical() ? '' : null" /> }
            @case ('condition') { <fg-condition /> }
            @case ('backups') { <fg-backups /> }
            @case ('effect') { <fg-effect /> }
            @case ('cannon') { <fg-cannon /> }
          }
        </div>
      </div>
      <dialog #drawer class="utility-drawer" [class.nav-drawer]="panel() === 'nav'" [attr.aria-label]="panel() === 'nav' ? 'Navigation' : 'Character status'" (close)="panel.set(null)" (click)="$event.target === drawer && drawer.close()">
        <div class="drawer-body">
          <div class="drawer-head"><b>{{ panel() === 'nav' ? 'Field Guide' : 'Character status' }}</b>
            <button class="ib" type="button" aria-label="Close panel" autofocus (click)="drawer.close()"><fg-icon name="x" /></button>
          </div>
          @if (panel() === 'nav') { <aside fg-sidebar [showToasts]="false" (navigated)="drawer.close()"></aside> }
          @if (panel() === 'status') { <aside fg-inspector (navigated)="drawer.close()"></aside> }
        </div>
      </dialog>
    }
    <div class="sr" aria-live="polite" aria-atomic="true">{{ game.announcement() }}</div>
    <datalist id="fg-party">@for (p of game.party(); track p) {<option [value]="p"></option>}</datalist>
  `,
})
export class Root {
  protected readonly game = inject(Game);
  private readonly app = inject(ApplicationRef);
  protected readonly hud = this.game.window === 'hud';

  private readonly drawer = viewChild<ElementRef<HTMLDialogElement>>('drawer');
  protected readonly panel = signal<'nav' | 'status' | null>(null);
  protected readonly compactNav = this.breakpoint('(max-width: 760px)');
  private readonly compactBoard = this.breakpoint('(max-width: 1120px)');
  protected readonly pinnedStatus = computed(() => !this.compactBoard() && this.game.screen() === 'play');

  private breakpoint(query: string) {
    const media = typeof matchMedia === 'function' ? matchMedia(query) : null;
    const matches = signal(media?.matches ?? false);
    const update = () => matches.set(media!.matches);
    media?.addEventListener?.('change', update);
    inject(DestroyRef).onDestroy(() => media?.removeEventListener?.('change', update));
    return matches.asReadonly();
  }

  protected showDrawer(panel: 'nav' | 'status'): void {
    this.panel.set(panel);
    this.drawer()?.nativeElement.showModal();
  }

  /** Per-character accent from its definition, so a third character needs no CSS. */
  protected readonly accent = computed(() => {
    const a = this.game.def().accent;
    const dark = this.game.skin() === 'dark';
    return { '--acc': dark ? a.dark : a.light, '--acc-ink': dark ? a.ink : '#ffffff' };
  });

  /** An overlay is open: everything behind it is inert, so Tab and clicks stay in the dialog. */
  protected readonly modal = computed(() => !!this.game.overlay() || !!this.game.pendingPhysical());

  constructor() {
    effect(() => {
      const panel = this.panel();
      if (this.modal() || (panel === 'nav' && !this.compactNav()) || (panel === 'status' && this.pinnedStatus())) this.drawer()?.nativeElement.close();
    });
    const off = this.game.native?.onMenuCommand(c => this.command(c));
    inject(DestroyRef).onDestroy(() => off?.());
    if (typeof document !== 'undefined') {
      effect(() => {
        const kind = this.game.overlay()?.kind ?? null;
        untracked(() => this.dialogFocus(kind));
      });
      // Return to the interrupted control, or the next step if the roll changed the card.
      let rollTrigger: Element | null = null;
      effect(() => {
        const pending = this.game.pendingPhysical();
        if (pending) rollTrigger = document.activeElement;
        else if (rollTrigger) {
          const trigger = rollTrigger;
          rollTrigger = null;
          queueMicrotask(() => {
            if (document.activeElement !== document.body || this.game.pendingPhysical()) return;
            const next = trigger instanceof HTMLElement && trigger !== document.body && trigger.isConnected
              && !trigger.closest('[inert], .resolving') ? trigger
              : document.querySelector<HTMLElement>('[role="dialog"] .pri:not(:disabled), .resolving .finish, .resolving .row-btns .pri, .hud-q input');
            next?.focus({ preventScroll: true });
          });
        }
      });
      // The window title and a polite announcement say which screen you're on.
      let first = true;
      effect(() => {
        const screen = this.game.screen();
        const def = this.game.def();
        const campaign = this.game.campaign();
        untracked(() => {
          const label = screen === 'library' ? 'Saved games' : SCREENS.find(s => s.id === screen)?.label(def) ?? 'Play';
          document.title = this.hud ? `${def.short} · ${campaign} · HUD` : `${label} · ${def.short} · ${campaign} · Field Guide`;
          if (!first && !this.hud) this.game.announce(`${label}`);
          first = false;
        });
      });
    }
    for (const note of this.game.takeStartupNotes()) this.game.toast(note, 'good', false, 9000);
  }

  /** Render and focus before the next keystroke. Otherwise a fast Space or Enter can
   * still activate the last board button while the dialog waits for a frame. */
  private openForTyping(dialog: Extract<Overlay, { kind: 'palette' | 'attack' | 'notes' | 'time' }>): void {
    this.game.open(dialog);
    this.app.tick();
  }

  /** Native menu commands (Electron). ⌘Z arrives here even while a text field has focus. */
  command(c: MenuCommand): void {
    const g = this.game;
    if (g.pendingPhysical() && c !== 'undo' && c !== 'redo') return;
    this.drawer()?.nativeElement.close();
    if (c === 'undo' || c === 'redo') {
      if (typing()) { document.execCommand(c); return; }
      if (g.pendingPhysical()) return;
      if (g.overlay()?.kind === 'attack') g.close();
      if (c === 'undo') g.undo(); else g.redo();
      return;
    }
    if (this.hud && c !== 'palette' && c !== 'hud') { g.native?.windows.focusMain(); return; }
    const screen = GO[c];
    if (screen) { g.go(screen); return; }
    switch (c) {
      case 'palette': this.openForTyping({ kind: 'palette' }); return;
      case 'hud': g.toggleHud(); return;
      case 'export': void g.exportToFile(); return;
      case 'import': void g.importFromFile(); return;
      case 'backups': g.open({ kind: 'backups' }); return;
      case 'reveal-data': void g.native?.store.reveal(); return;
      case 'toggle-edit': g.toggleEdit(); return;
      case 'short-rest': g.go('play'); g.open({ kind: 'rest', rest: 'short' }); return;
      case 'long-rest': g.go('play'); g.open({ kind: 'rest', rest: 'long' }); return;
      case 'advance-time': this.openForTyping({ kind: 'time' }); return;
    }
  }

  /** Who had focus when a dialog opened, to give it back when the dialog closes. */
  private trigger: HTMLElement | null = null;
  private openKind: string | null = null;

  /** Focus into a dialog when it opens (its first field, else its main button), and back to the trigger when it closes. */
  private dialogFocus(kind: string | null): void {
    if (kind && !this.openKind) {
      const a = document.activeElement;
      this.trigger = a instanceof HTMLElement && a !== document.body ? a : null;
    }
    if (kind) {
      setTimeout(() => {
        const dlg = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
        if (!dlg || dlg.contains(document.activeElement)) return;
        const pick = (sel: string) => dlg.querySelector<HTMLElement>(sel);
        const target = pick('[autofocus]') ?? pick('input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])')
          ?? pick('.btn.pri:not([disabled])') ?? pick('button:not([disabled])');
        if (target) target.focus();
        else { dlg.tabIndex = -1; dlg.focus(); }
      });
    } else if (this.openKind) {
      const t = this.trigger;
      this.trigger = null;
      setTimeout(() => {
        if (t?.isConnected && !t.closest('[inert]') && (document.activeElement === document.body || !document.activeElement)) t.focus();
      });
    }
    this.openKind = kind;
  }

  onKey(e: KeyboardEvent): void {
    const g = this.game;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (g.pendingPhysical()) {
      if (e.key === 'Escape') { e.preventDefault(); g.skipPhysical(); }
      return;
    }
    if (document.querySelector('.roll-log:popover-open')) return;

    if (this.drawer()?.nativeElement.open) {
      if (!mod || !['k', 'f', '[', ']', '1', '2', '3', '4', '5', '6', '7', '8', '9'].includes(key)) return;
      this.drawer()?.nativeElement.close();
    }
    if (mod && !e.altKey) {
      if (!this.hud && !g.overlay() && !e.shiftKey) {
        if (key === '[' || key === ']') {
          e.preventDefault();
          g.navigate(key === '[' ? 'back' : 'forward');
          return;
        }
        if (key === 'f') {
          e.preventDefault();
          const input = document.querySelector<HTMLInputElement>(g.screen() === 'wiki' ? 'fg-wiki input' :
            '.board-host input[type=search], .board-host input[aria-label="Filter spells"]');
          if (input) { input.focus(); input.select(); }
          else { this.openForTyping({ kind: 'palette' }); }
          return;
        }
      }
      // In Electron the menu accelerators handle these; the browser build needs them here.
      if (g.native) return;
      if (key === 'k') { e.preventDefault(); this.openForTyping({ kind: 'palette' }); return; }
      if (key === 'z' && !typing()) { e.preventDefault(); this.command(e.shiftKey ? 'redo' : 'undo'); return; }
      if (key === 'e' && !e.shiftKey) { e.preventDefault(); g.toggleEdit(); return; }
      const screen = key === '8' ? 'library' : SCREENS.find(s => s.key === key)?.id;
      if (screen && !e.shiftKey) { e.preventDefault(); g.go(screen); }
      return;
    }

    if (e.key === 'Escape') {
      if (g.overlay()) { e.preventDefault(); g.close(); return; }
      if (g.screen() === 'library' || g.screen() === 'wiki') {
        e.preventDefault();
        if (g.backStack().length) g.navigate('back'); else g.go('play');
        return;
      }
      if (typing()) (document.activeElement as HTMLElement | null)?.blur();
      return;
    }

    // Single-key shortcuts: never while typing or composing, never on a held key (it would flip a token back and forth),
    // never with an overlay open, never in the HUD or the Library, and not at all when switched off.
    if (e.repeat || e.isComposing || !g.settings().keys) return;
    if (typing(e.target) || g.overlay() || e.altKey || mod || this.hud || g.screen() === 'library') return;
    if (key === 'j') { e.preventDefault(); this.openForTyping({ kind: 'notes' }); return; }
    if (e.key === '-' || e.key === '+') { e.preventDefault(); this.openForTyping({ kind: 'palette', query: e.key === '-' ? '-' : '+' }); return; }
    if (g.screen() !== 'play') return;
    const c = g.combat();
    switch (key) {
      case 'a': if (c) { e.preventDefault(); g.toggleToken('action'); } return;
      case 'b': if (c) { e.preventDefault(); g.toggleToken('bonus'); } return;
      case 'r': if (c) { e.preventDefault(); g.toggleToken('reaction'); } return;
      case 'm': { const el = document.getElementById('fg-move'); if (el) { e.preventDefault(); el.focus(); } return; }
      case 'h': e.preventDefault(); this.openForTyping({ kind: 'attack' }); return;
      case 'e': if (c?.turn) { e.preventDefault(); g.act({ type: 'endTurn' }); } return;
      case 'n': if (c && !c.turn) { e.preventDefault(); g.act({ type: 'startTurn' }); } return;
    }
  }
}
