import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { formatClock } from '../../engine/core';
import { hpMax, isDead } from '../../engine/derive';
import { currentSession, recap, recapLine, sessionSeconds } from '../../engine/journal';
import { CharacterState } from '../../engine/state';
import { StoredBackup } from '../platform/bridge';
import { Game, Settings } from '../game/game';
import { Icon } from '../ui/ui';
import { dayLabel, realLength, since, tildify } from '../power/format';
import { journalFocus } from '../power/recap';

interface Card {
  characterId: string;
  id: string;
  session: string;
  cur: boolean;
  campaign: string;
  last: string;
  leftOff: string;
  hp: number;
  max: number;
  temp: number;

}

/** The character library: one card per character, recent sessions, backups and app settings. */
@Component({
  selector: '[fg-library]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'app-lib' },
  template: `
    <aside class="lib-side">
      <div class="lib-brand"><span class="lib-mark"><fg-icon name="sparkle" /></span><b>Field Guide</b><small>{{ version() }}</small></div>
      <nav class="nav" aria-label="Library">
        <button type="button" aria-current="true"><fg-icon name="user" />Saved games<kbd>{{ game.saves().length }}</kbd></button>
        <button type="button" (click)="game.go('journal')"><fg-icon name="scroll" />{{ game.def().short }}’s journal</button>
        <button type="button" (click)="game.go('sheet')"><fg-icon name="book" />{{ game.def().short }}’s sheet</button>
      </nav>
      <div class="lib-actions">
        <button class="btn" type="button" (click)="game.importFromFile()"><fg-icon name="upload" s />Import backup…</button>
        <button class="btn" type="button" (click)="game.exportToFile()"><fg-icon name="folder" s />Export…</button>
        <button class="btn" type="button" (click)="game.open({ kind: 'backups' })"><fg-icon name="clock" s />Backups…</button>
      </div>
      <section class="lib-set" aria-label="Settings">
        <div class="side-h">Party &amp; settings</div>
        <div class="lib-set-row"><span>Theme</span>
          <div class="seg" role="group" aria-label="Theme">
            @for (t of themes; track t.id) { <button type="button" [attr.aria-pressed]="game.settings().skin === t.id" (click)="set({ skin: t.id })">{{ t.label }}</button> }
          </div>
        </div>
        <div class="lib-set-row"><span>Dice</span>
          <div class="seg" role="group" aria-label="Dice">
            <button type="button" [attr.aria-pressed]="!game.settings().physical" (click)="set({ physical: false })">Digital</button>
            <button type="button" [attr.aria-pressed]="game.settings().physical" title="Every roll asks for the faces you rolled" (click)="set({ physical: true })">Physical</button>
          </div>
        </div>
        <div class="lib-set-row"><span>Single-key shortcuts</span>
          <div class="seg" role="group" aria-label="Single-key shortcuts">
            <button type="button" [attr.aria-pressed]="game.settings().keys" title="A, B, R, H, E, N, − and + act on the board" (click)="set({ keys: true })">On</button>
            <button type="button" [attr.aria-pressed]="!game.settings().keys" title="For speech input or a shared keyboard. ⌘ shortcuts still work." (click)="set({ keys: false })">Off</button>
          </div>
        </div>
        <div class="lib-set-row"><span>Sidebar</span>
          <div class="seg" role="group" aria-label="Sidebar">
            <button type="button" [attr.aria-pressed]="game.settings().sidebar" (click)="set({ sidebar: true })">Shown</button>
            <button type="button" [attr.aria-pressed]="!game.settings().sidebar" (click)="set({ sidebar: false })">Hidden</button>
          </div>
        </div>
        <div class="lib-set-row party-row"><span [title]="game.campaign()">Party</span>
          <div class="party">
            @for (p of game.party(); track p) {
              <span class="chip cond">{{ p }}<button class="ib" type="button" [attr.aria-label]="'Remove ' + p" (click)="dropAlly(p)"><fg-icon name="x" s /></button></span>
            }
            <form class="ally-add" (submit)="$event.preventDefault(); addAlly()">
              <input class="inp" type="text" maxlength="40" id="fg-ally" placeholder="Add ally" [attr.aria-label]="'Add an ally to ' + game.campaign() + ' with Enter'" [value]="ally()" (input)="ally.set($any($event.target).value)">
              <button class="ib" type="submit" aria-label="Add ally" [disabled]="!ally().trim()"><fg-icon name="plus" s /></button>
            </form>
          </div>
        </div>
      </section>
      <div class="lib-foot">
        <fg-icon name="folder" s />
        @if (game.native; as n) {
          <span><b [title]="n.store.location">{{ folder() }}</b><small>{{ snapLine() }}</small>
            <button class="link" type="button" (click)="n.store.reveal()">{{ revealLabel() }}</button></span>
        } @else if (game.saveFailed()) {
          <span><b>Some changes aren’t saved</b><small>Export a backup before you close or reload this page.</small></span>
        } @else {
          <span><b>This browser</b><small>Saved in its local storage. Export a backup to keep a copy elsewhere.</small></span>
        }
      </div>
    </aside>

    <section class="lib-main">
      <div class="hd"><h2>Saved games</h2><p>Resume a game or start fresh with the same character.</p></div>
      <div class="lib-grid">
        @for (group of groups(); track group.def.id) {
          @let def = group.def;
          <article class="lc" [style]="group.style" [attr.aria-label]="def.name">
            <div class="lc-art" [class.no-banner]="!def.banner">
              @if (def.banner; as b) { <img [src]="b.src" [alt]="b.alt"> }
            </div>
            <div class="lc-b">
              <div class="lc-h">@if (def.portrait; as p) {<img [src]="p.src" alt="">} @else {<span class="lc-noav"></span>}<span><b>{{ def.name }}</b><small>{{ def.race }} · {{ def.subclass }} {{ def.level }}</small></span></div>
              @if (creating() === def.id) {
                <form class="lc-new" (keydown.escape)="$event.stopPropagation(); creating.set(null)" (submit)="$event.preventDefault(); game.newGame(def, name.value)">
                  <label>New game for {{ def.short }}
                    <input #name class="inp" required maxlength="80" placeholder="Campaign or one-shot name">
                  </label>
                  <span class="hint">Start with full HP, starting gear and a fresh journal. Your other games stay saved.</span>
                  <div class="row">
                    <button class="btn" type="button" (click)="creating.set(null)">Cancel</button>
                    <button class="btn pri" type="submit">Start game</button>
                  </div>
                </form>
              } @else {
                <button class="btn" type="button" (click)="creating.set(def.id)"><fg-icon name="plus" s />New game with {{ def.short }}</button>
              }
              @for (c of group.games; track c.id) {
                <section class="lc-game" [class.active]="c.cur" [attr.aria-label]="c.campaign">
                  <div class="lc-title"><strong>{{ c.campaign }}</strong>@if (c.cur) { <small>Current</small> }</div>
                  <span>{{ c.session }}{{ c.last ? ' · ' + c.last : '' }}</span>
                  <span>{{ c.leftOff }}</span>
                  <div class="lc-f">
                    <span class="hpchip"><span class="mini-bar"><i [style.width.%]="pct(c.hp, c.max + c.temp)"></i>@if (c.temp) {<i class="tmp" [style.width.%]="pct(c.temp, c.max + c.temp)"></i>}</span>{{ c.hp }}/{{ c.max }} HP{{ c.temp ? ' +' + c.temp : '' }}</span>
                    <button class="btn" [class.pri]="c.cur" type="button" (click)="open(c.id)">{{ c.cur ? 'Back to play' : c.last ? 'Open game' : 'Play' }}</button>
                  </div>
                </section>
              }
            </div>
          </article>
        }
      </div>
      <div class="sl">Recent sessions<span>Resume with saved stats or read a recap</span></div>
      @if (sessions().length) {
        <div class="lib-sess">
          @for (r of sessions(); track r.key) {
            <div>
              <span>{{ r.date }}</span>
              @if (r.def.portrait; as p) {<img [src]="p.src" alt="">} @else {<span></span>}
              <span class="t" [title]="r.line"><b>{{ r.def.short }} · {{ r.campaign }} · Session {{ r.n }}{{ r.title ? ' · ' + r.title : '' }}</b> · {{ r.line }}</span>
              <span class="num">{{ r.length }}</span>
              <span class="session-actions">
                <button class="btn" type="button" (click)="showRecap(r.id, r.n)">Recap</button>
                @if (r.resumable) { <button class="btn pri" type="button" (click)="resume(r.id, r.n)">Resume</button> }
              </span>
            </div>
          }
        </div>
      } @else {
        <div class="empty">No sessions yet. A session starts with the first thing you do at the table.</div>
      }
    </section>
  `,
})
export class LibraryScreen {
  protected readonly game = inject(Game);
  protected readonly themes: { id: Settings['skin']; label: string }[] = [{ id: 'system', label: 'System' }, { id: 'dark', label: 'Dark' }, { id: 'light', label: 'Light' }];
  private readonly snaps = signal<StoredBackup[] | null>(null);

  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('name');

  constructor() {
    effect(() => {
      const input = this.nameInput();
      if (input) queueMicrotask(() => input.nativeElement.focus());
    });
    this.game.native?.backups.list().then(l => this.snaps.set(l), () => this.snaps.set([]));
  }

  protected readonly version = computed(() => this.game.native ? `Version ${this.game.native.version} · offline` : 'Web app · works offline');
  protected readonly folder = computed(() => tildify(this.game.native?.store.location ?? ''));
  protected readonly revealLabel = computed(() => this.game.platform === 'darwin' ? 'Show in Finder' : this.game.platform === 'win32' ? 'Show in Explorer' : 'Open folder');
  protected readonly snapLine = computed(() => {
    const l = this.snaps();
    if (l === null) return 'Checking snapshots…';
    if (!l.length) return 'No snapshots yet';
    return `Snapshot ${since(l[0].createdAt)} · ${l.length} kept`;
  });

  protected readonly creating = signal<string | null>(null);
  protected readonly cards = computed<Card[]>(() => {
    const active = this.game.activeId();
    this.game.state();
    return this.game.saves().map(({ id, def, profile: p }) => {
      const s = this.game.stateOf(id);
      const j = this.game.journalOf(id);
      const last = currentSession(j) ?? j.sessions.at(-1);
      const cur = id === active;
      const played = p.lastPlayed ?? last?.startedReal;
      return {
        id, characterId: def.id, cur, campaign: p.campaign, last: played ? dayLabel(played) : '', leftOff: leftOff(s),
        session: last ? `Session ${last.n}${last.title ? ' · ' + last.title : ''}${last.endedReal ? ' · Ended' : cur ? ' · Live' : ' · Paused'}` : 'No sessions yet',
        hp: s.hp, max: hpMax(def, s), temp: s.temp,
      };
    });
  });

  protected readonly groups = computed(() => {
    const dark = this.game.skin() === 'dark';
    return this.game.characters.map(def => ({
      def, games: this.cards().filter(c => c.characterId === def.id),
      style: { '--acc': dark ? def.accent.dark : def.accent.light, '--acc-ink': dark ? def.accent.ink : '#ffffff' },
    }));
  });

  protected readonly sessions = computed(() => {
    this.game.journal();
    const rows = this.game.saves().flatMap(({ id, def, profile }) => {
      const j = this.game.journalOf(id);
      return j.sessions.map(s => ({ id, def, profile, j, s }));
    });
    rows.sort((a, b) => Date.parse(b.s.startedReal) - Date.parse(a.s.startedReal));
    return rows.slice(0, 8).map(({ id, def, profile, j, s }) => ({
      key: `${id}:${s.n}`, id, campaign: profile.campaign, def, n: s.n, title: s.title,
      resumable: this.game.canResume(s.n, id), date: dayLabel(s.startedReal), line: recapLine(recap(j, s.n)),
      length: realLength(sessionSeconds(s)),
    }));
  });

  protected pct(v: number, total: number): number { return total > 0 ? Math.max(0, Math.min(100, (v / total) * 100)) : 0; }

  protected set(p: Partial<Settings>): void { this.game.setSettings(p); }

  /** The rest of the party: offered wherever a feature names an ally. */
  protected readonly ally = signal('');
  protected addAlly(): void {
    const name = this.ally().trim().slice(0, 40);
    const party = this.game.party();
    if (!name || party.some(p => p.toLowerCase() === name.toLowerCase())) { this.ally.set(''); return; }
    if (party.length >= 12) { this.game.toast('The party list holds 12 names.', 'bad'); return; }
    this.game.setParty([...party, name]);
    this.ally.set('');
  }
  protected dropAlly(name: string): void { this.game.setParty(this.game.party().filter(p => p !== name)); }

  /** Open a character: back to play for the current one, a switch for another. */
  protected open(id: string): void {
    if (id === this.game.activeId()) this.game.go('play');
    else this.game.switchCharacter(id);
  }

  protected resume(id: string, n: number): void {
    this.open(id);
    this.game.selectSession(n);
  }

  protected showRecap(id: string, n: number): void {
    journalFocus.set(n);
    if (id !== this.game.activeId()) this.game.switchCharacter(id);
    this.game.go('journal');
  }
}

function leftOff(s: CharacterState): string {
  const time = formatClock(s.clock.now);
  if (isDead(s)) return `Dead · ${time}`;
  if (s.hp <= 0) return `At 0 HP${s.death.stable ? ', stable' : ', dying'} · ${time}`;
  const c = s.combat;
  if (c) return `${c.round ? `Combat, round ${c.round}${c.turn ? ', your turn' : ''}` : 'Combat, before your first turn'} · ${time}`;
  if (s.rest) return `Short rest · ${time}`;
  return `Exploring · ${time}`;
}
