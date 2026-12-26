import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { sessionSeconds } from '../../engine/journal';
import { Game, SCREENS, Screen } from '../game/game';
import { Toasts } from './toasts';
import { Icon, MOD_KEY } from '../ui/ui';

const GROUPS = [
  { name: 'Adventure', ids: ['play', 'journal', 'sheet'] },
  { name: 'Reference', ids: ['spells', 'checks', 'satchel', 'companion', 'wiki'] },
].map(group => ({ name: group.name, pages: group.ids.map(id => SCREENS.find(page => page.id === id)!) }));

@Component({
  selector: '[fg-sidebar]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Toasts],
  host: { class: 'side' },
  template: `
    <button class="who" type="button" title="Switch saved game" (click)="go('library')">
      <span class="pc-av">@if (def().portrait; as p) { <img [src]="p.src" alt=""> } @else { <fg-icon name="user" /> }</span>
      <span class="pc-body"><b>{{ def().short }}</b><span>Level {{ def().level }} · {{ def().subclass }}</span></span>
      <fg-icon name="chev" s />
    </button>
    <nav class="nav" aria-label="Screens">
      @for (group of groups; track group.name) {
        <h2 class="nav-label">{{ group.name }}</h2>
        @for (s of group.pages; track s.id) {
          <button type="button" [attr.aria-current]="game.screen() === s.id ? 'page' : null" [title]="s.label(def()) + ' (' + key + s.key + ')'" (click)="go(s.id)">
            <fg-icon [name]="s.id === 'companion' && !def().cannon ? 'music' : s.icon" />{{ s.label(def()) }}
            @if (game.screen() === s.id) { <span class="nav-active-dot"></span> }
          </button>
        }
      }
    </nav>
    <details class="side-shortcuts">
      <summary><fg-icon name="bolt" />Table shortcuts<fg-icon name="chevron-down" s /></summary>
      <div class="side-tools" role="group" aria-label="Quick access">
        <button type="button" (click)="game.open({ kind: 'notes' })" aria-label="Notes"><fg-icon name="scroll" s />Notes@if (game.settings().keys) { <kbd>J</kbd> }</button>
        <button type="button" (click)="game.open({ kind: 'attack' })"><fg-icon name="shield" s />I’m hit</button>
        <button type="button" (click)="game.open({ kind: 'condition' })"><fg-icon name="warn" s />Conditions</button>
        <button type="button" (click)="game.open({ kind: 'effect' })"><fg-icon name="sparkle" s />Effects</button>
        <button type="button" (click)="game.open({ kind: 'rest', rest: 'short' })"><fg-icon name="moon" s />Rest</button>
        <button type="button" (click)="game.open({ kind: 'time' })"><fg-icon name="clock" s />Time</button>
      </div>
    </details>
    @if (showToasts()) { <fg-toasts /> }
    <div class="session-picker">
      <div><span class="nav-label">Session</span>
        <button class="link" type="button" (click)="game.open({ kind: 'new-session' })"><fg-icon name="plus" s />New</button>
      </div>
      @if (game.session() || game.savedSessions().length) {
        <select class="inp" id="fg-session" aria-label="Switch session" (change)="game.selectSession(+$any($event.target).value); navigated.emit()">
          @if (game.session(); as active) { <option selected [value]="active.n">{{ active.title || 'Session ' + active.n }}</option> }
          @else { <option selected disabled value="">Resume a session…</option> }
          @if (game.savedSessions().length) { <optgroup label="Resume with saved stats">
            @for (s of game.savedSessions(); track s.n) {
              <option [value]="s.n">Session {{ s.n }}{{ s.title ? ' · ' + s.title : '' }} · {{ s.detail }}</option>
            }
          </optgroup> }
        </select>
        @if (game.session()) { <small><i></i>In session · {{ length() }}</small> }
      } @else { <p>Your first action starts a session.</p> }
    </div>
    <nav class="nav side-bottom" aria-label="Game management">
      <button type="button" [attr.aria-current]="game.screen() === 'library' ? 'page' : null" (click)="go('library')"><fg-icon name="folder" />Saved games</button>
      <button type="button" (click)="go('library', 'fg-ally')"><fg-icon name="sliders" />Party &amp; settings</button>
    </nav>
  `,
})
export class Sidebar {
  protected readonly game = inject(Game);
  protected readonly groups = GROUPS;
  protected readonly key = MOD_KEY;
  protected readonly def = this.game.def;
  readonly showToasts = input(true);
  readonly navigated = output<void>();
  private readonly tick = signal(Date.now());

  constructor() {
    const timer = setInterval(() => this.tick.set(Date.now()), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected go(screen: Screen, focusId?: string): void {
    this.navigated.emit();
    this.game.go(screen, focusId);
  }

  protected readonly length = computed(() => {
    const session = this.game.session();
    if (!session) return '';
    const min = Math.max(0, Math.round(sessionSeconds(session, this.tick()) / 60));
    return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
  });
}
