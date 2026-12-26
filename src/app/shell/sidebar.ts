import { sessionSeconds } from '../../engine/journal';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DestroyRef } from '@angular/core';
import { Toasts } from './toasts';
import { Game, SCREENS } from '../game/game';
import { Icon, MOD_KEY, ago } from '../ui/ui';

@Component({
  selector: '[fg-sidebar]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Toasts],
  host: { class: 'side' },
  template: `
    <button class="who" type="button" [title]="def().name + ' · ' + campaign() + ' — Switch game'" (click)="game.go('library')">
      <span class="pc-av"><img [src]="def().portrait?.src ?? ''" alt=""></span>
      <span class="pc-body"><b>{{ def().short }}</b><span>{{ campaign() }}</span></span>
      <fg-icon name="chevron-right" />
    </button>
    <div class="session-picker">
      <div><label for="fg-session">Session{{ game.session()?.title ? ' ' + game.session()!.n : '' }}</label>
        <button class="link" type="button" title="Save this session and start with fresh stats" (click)="game.open({ kind: 'new-session' })">+ New session</button>
      </div>
      <select class="inp" [disabled]="!game.session() && !game.savedSessions().length" [title]="game.session()?.title || 'Switch session'" id="fg-session" aria-label="Switch session" (change)="game.selectSession(+$any($event.target).value)">
        @if (game.session(); as active) {
          <option selected [value]="active.n">{{active.title || 'Session ' + active.n}}</option>
        } @else {
          <option selected disabled value="">{{ game.savedSessions().length ? 'Resume a session…' : 'No sessions yet' }}</option>
        }
        @if (game.savedSessions().length) {
          <optgroup label="Resume with saved stats">
            @for (s of game.savedSessions(); track s.n) {
              <option [value]="s.n">Session {{ s.n }}{{ s.title ? ' · ' + s.title : '' }} · {{ s.detail }}</option>
            }
          </optgroup>
        }
      </select>
    </div>
    <nav class="nav" aria-label="Screens">
      @for (s of screens; track s.id) {
        @if (s.id === 'journal') { <div class="nav-rule"></div> }
        <button type="button" [attr.aria-current]="game.screen() === s.id" (click)="game.go(s.id)">
          <fg-icon [name]="s.id === 'companion' && !def().cannon ? 'music' : s.icon" />{{ s.id === 'play' && game.combat() ? (game.combat()!.round ? 'Combat · Round ' + game.combat()!.round : game.combat()!.initiative === null ? 'Roll initiative' : 'Combat · waiting') : s.label(def()) }}<kbd>{{ key }}{{ s.key }}</kbd>
        </button>
      }
      <div class="nav-rule"></div>
      <button type="button" (click)="game.go('library')"><fg-icon name="folder" />Saved games<kbd>{{ key }}8</kbd></button>
      <button type="button" (click)="game.go('library', 'fg-ally')"><fg-icon name="cog" />Party &amp; settings</button>
    </nav>
    <div class="side-tools" role="group" aria-label="Quick access">
      <button type="button" (click)="game.open({ kind: 'notes' })" aria-label="Notes"><fg-icon name="scroll" s />Notes@if (game.settings().keys) {<kbd>J</kbd>}</button>
      <button type="button" (click)="game.open({ kind: 'attack' })"><fg-icon name="shield" s />I’m hit</button>
      <button type="button" (click)="game.open({ kind: 'condition' })"><fg-icon name="warn" s />Conditions</button>
      <button type="button" (click)="game.open({ kind: 'effect' })"><fg-icon name="sparkle" s />Effects</button>
      <button type="button" (click)="game.open({ kind: 'rest', rest: 'short' })"><fg-icon name="moon" s />Rest</button>
      <button type="button" (click)="game.open({ kind: 'time' })"><fg-icon name="clock" s />Time</button>
    </div>
    @if (game.settings().sidebar) { <fg-toasts /> }
    @if (recent().length) { <div class="recent">
      <div class="side-h">Recent<button class="ib" type="button" title="Session journal" aria-label="Session journal" (click)="game.go('journal')"><fg-icon name="scroll" s /></button></div>
      @for (r of recent(); track r.id) {
        <div class="rl" [class.good]="r.tone === 'good'" [class.bad]="r.tone === 'bad'" [title]="r.text"><b>{{ r.when }}</b><span>{{ r.text }}</span></div>
      }
    </div> }
    <div class="side-foot">
      @if (game.session(); as s) {

        <div class="row"><span>{{ status() }}</span><span class="num">{{ length() }}</span></div>
      } @else {
        <b>Ready to play</b>
        <div class="row">Your first action starts a session.</div>
      }
    </div>
  `,
})
export class Sidebar {
  protected readonly game = inject(Game);
  protected readonly screens = SCREENS;
  protected readonly key = MOD_KEY;
  protected readonly def = this.game.def;
  protected readonly campaign = this.game.campaign;

  /** Ticks every 30 s so the session length stays current. */
  private readonly tick = signal(Date.now());

  constructor() {
    const t = setInterval(() => this.tick.set(Date.now()), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(t));
  }

  /** The last few things that happened: no rolls, turn markers or undo bookkeeping (the journal keeps those). */
  protected readonly recent = computed(() => {
    const j = this.game.journal();
    const now = this.tick();
    const out: { id: number; when: string; text: string; tone: string | undefined }[] = [];
    for (let i = j.entries.length - 1; i >= 0 && out.length < 3; i--) {
      const e = j.entries[i];
      if (e.session !== this.game.session()?.n) continue;
      if (e.kind === 'roll' || e.kind === 'session' || e.kind === 'turn') continue;
      if (e.kind === 'edit' && /^(Undid|Redid): /.test(e.text)) continue;
      // Within a fight the round says when; otherwise real time does, since the game clock may not have moved.
      const when = e.round ? `R${e.round}` : ago(Math.max(0, (now - Date.parse(e.real)) / 1000));
      out.push({ id: e.id, when, text: e.text, tone: e.tone });
    }
    return out;
  });

  protected readonly status = computed(() => {
    const s = this.game.state();
    if (s.combat) return s.combat.round ? `Combat · round ${s.combat.round}` : 'Combat';
    if (s.rest) return 'Short rest';
    return 'Exploring';
  });

  protected readonly length = computed(() => {
    const s = this.game.session();
    if (!s) return '';
    const min = Math.max(0, Math.round(sessionSeconds(s, this.tick()) / 60));
    return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
  });
}
