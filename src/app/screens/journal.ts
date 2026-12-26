import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { formatClock, formatDuration } from '../../engine/core';
import { JournalEntry, Session, recap, recapLine, sessionSeconds } from '../../engine/journal';
import { Game } from '../game/game';
import { Icon } from '../ui/ui';
import { clockTime, dayLabel, fullDate, realLength } from '../power/format';
import { copyText, journalFocus, recapText } from '../power/recap';

type Kind = JournalEntry['kind'];

const FILTERS: { id: string; label: string; kinds: Kind[] }[] = [
  { id: 'all', label: 'All', kinds: [] },
  { id: 'roll', label: 'Rolls', kinds: ['roll'] },
  { id: 'hp', label: 'HP', kinds: ['hp', 'death'] },
  { id: 'spell', label: 'Spells', kinds: ['cast', 'conc'] },
  { id: 'combat', label: 'Combat', kinds: ['combat', 'turn'] },
  { id: 'rest', label: 'Rest & time', kinds: ['rest', 'time', 'effect'] },
  { id: 'gear', label: 'Gear', kinds: ['item', 'resource', 'cannon', 'condition'] },
  { id: 'notes', label: 'Notes', kinds: ['memo'] },
  { id: 'other', label: 'Other', kinds: ['note', 'edit', 'session', 'legacy', 'refused'] },
];

const ICON: Record<Kind, string> = {
  hp: 'heart', death: 'warn', conc: 'sparkle', cast: 'wand', resource: 'bolt', combat: 'swords', turn: 'play', time: 'clock', rest: 'moon',
  effect: 'sparkle', condition: 'warn', item: 'bag', cannon: 'cog', note: 'scroll', memo: 'pin', edit: 'lock', roll: 'dice', session: 'pin', legacy: 'folder', refused: 'warn',
};

const PAGE = 300;

@Component({
  selector: '[fg-journal]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'content' },
  template: `
    <div class="hd">
      <h2>Session journal</h2>
      <p>{{ game.def().short }} · {{ game.campaign() }}</p>
      <div class="act">
        <button class="btn" type="button" (click)="game.open({ kind: 'notes' })"><fg-icon name="scroll" s />Notes</button>
        <button class="btn ghost" type="button" (click)="game.go('library')"><fg-icon name="folder" s />Switch game</button>
        <button class="btn pri" type="button" (click)="game.go('play')"><fg-icon name="play" s />Back to play</button>
      </div>
    </div>
    <div class="jr-session">
      @if (game.session(); as cur) {
        <div><b>Live · Session {{ cur.n }}{{ cur.title ? ' · ' + cur.title : '' }}</b><p>{{ length(cur) }} at the table</p></div>
        <button class="btn" type="button" (click)="game.open({ kind: 'end-session' })"><fg-icon name="check" s />End session {{ cur.n }}</button>
      } @else {
        <div><b>No active session</b><p>Resume a saved session below or start fresh.</p></div>
      }
      <button class="btn" type="button" (click)="game.open({ kind: 'new-session' })"><fg-icon name="plus" s />New session</button>
    </div>

    @if (!sessions().length && !game.journal().entries.length) {
      <div class="empty jr-empty">
        <fg-icon name="scroll" />
        <b>{{ game.campaign() }} journal</b>
        <p>Rolls, damage, spells and rests will appear here as you play.</p>
      </div>
    } @else {
    <div class="jr">
      <nav class="jr-side" aria-label="Sessions">
        @for (s of sessions(); track s.n) {
          <button type="button" [attr.aria-current]="selected() === s.n" (click)="pick(s.n)">
            <b>Session {{ s.n }}{{ s.title ? ' · ' + s.title : '' }}</b>
            <small>{{ day(s.startedReal) }} · {{ length(s) }}@if (!s.endedReal) {<span class="jr-live"> · Playing</span>} @else if (!game.canResume(s.n)) { · Recap only }</small>
          </button>
        }
        @if (game.journal().entries.length) {
          <button type="button" class="jr-all" [attr.aria-current]="selected() === 'all'" (click)="pick('all')">
            <b>Everything</b><small>{{ game.journal().entries.length }} {{ game.journal().entries.length === 1 ? 'entry' : 'entries' }}</small>
          </button>
        }
      </nav>

      <section class="jr-main" aria-label="Selected session">
        <div class="jr-head">
          @if (renaming() && session(); as s) {
            <input #rn class="inp jr-rename" type="text" maxlength="120" [value]="s.title" placeholder="Name this session" aria-label="Session name"
              (keydown.enter)="commit($event)" (keydown.escape)="cancel()" (blur)="commit($event)">
          } @else {
            <h3>{{ title() }}</h3>
            @if (session()) { <button class="link" type="button" (click)="renaming.set(true)">Rename</button> }
          }
          <span class="r">
            @if (session(); as s) {
              @if (s.endedReal && game.canResume(s.n)) {
                <button class="btn pri" type="button" (click)="game.selectSession(s.n)">Resume session {{ s.n }}</button>
              }
            }
            @if (filter() === 'notes') {
              <button class="btn" type="button" [disabled]="!filtered().length" (click)="copyNotes()" title="Copy matching journal notes, oldest first"><fg-icon name="pin" s />Copy notes</button>
            } @else {
              <button class="btn" type="button" [disabled]="!list().length" (click)="copy()"><fg-icon name="scroll" s />Copy recap</button>
            }
          </span>
        </div>
        <p class="jr-line">{{ meta() }}</p>
        @if (session()?.endedReal && !game.canResume(session()!.n)) {
          <p class="hint">This older session has a recap only. Separate stats weren’t recorded.</p>
        }

        @if (filter() !== 'notes') {
          <div class="recap">
            <div><small>Damage taken</small><b class="num">{{ r().damageTaken }}</b><span>{{ r().downs ? r().downs + '× to 0 HP' : 'Never dropped' }}</span></div>
            <div><small>Healed</small><b class="num">{{ r().healed }}</b><span>HP regained</span></div>
            <div><small>Spells cast</small><b class="num">{{ spellCount() }}</b><span [title]="spellList()">{{ spellList() || 'None' }}</span></div>
            <div><small>Fights</small><b class="num">{{ r().combats }}</b><span>{{ r().rounds }} round{{ r().rounds === 1 ? '' : 's' }}</span></div>
            <div><small>Rests</small><b class="num">{{ r().shortRests + r().longRests }}</b><span>{{ r().shortRests }} short · {{ r().longRests }} long</span></div>
            <div><small>Natural 20s</small><b class="num">{{ r().nat20s }}</b><span>{{ r().nat1s }} natural 1{{ r().nat1s === 1 ? '' : 's' }}</span></div>
            <div><small>At the table</small><b class="num">{{ realTime() || '–' }}</b><span>{{ r().entries }} {{ r().entries === 1 ? 'entry' : 'entries' }}</span></div>
            <div><small>In the game</small><b class="num">{{ r().gameDuration ? dur(r().gameDuration!) : '–' }}</b><span>{{ gameSpan() }}</span></div>
          </div>

          @if (r().highlights.length) {
            <ul class="jr-hl" aria-label="Highlights">
              @for (h of r().highlights; track $index) { <li><fg-icon name="sparkle" s />{{ h }}</li> }
            </ul>
          }
        }

        <div class="jr-tools">
          <div class="chips" role="group" aria-label="Filter entries">
            @for (f of filters; track f.id) {
              <button class="chip" type="button" [attr.aria-pressed]="filter() === f.id" (click)="setFilter(f.id)">{{ f.label }}<small class="num">{{ counts()[f.id] ?? 0 }}</small></button>
            }
          </div>
          <input class="inp" type="search" placeholder="Search entries" aria-label="Search entries" [value]="text()" (input)="search($event)">
        </div>

        <div class="jr-list" #entries role="list" aria-label="Entries, newest first">
          @for (e of shown(); track e.id) {
            <div class="je" role="listitem" [class.jr-note]="e.kind === 'memo'" [class.good]="tone(e) === 'good'" [class.bad]="tone(e) === 'bad'" [title]="fullDate(e.real)">
              <span class="tm">{{ clock(e.at) }}@if (e.kind === 'memo' && (e.round || selected() === 'all')) {
                <small>@if (selected() === 'all') {Session {{ e.session }} }@if (e.round) {R{{ e.round }}}</small>
              }</span>
              <span class="k"><fg-icon [name]="icon(e.kind)" s /></span>
              <span class="tx">{{ e.text }}</span>
              <span class="rt">@if (e.roll) {<span>{{ e.roll.detail }}</span>@if (e.roll.nat === 20) {<b class="jr-nat good"> nat 20</b>} @else if (e.roll.nat === 1) {<b class="jr-nat bad"> nat 1</b>}}</span>
            </div>
          } @empty {
            <div class="empty">
              @if (filter() === 'notes' && !counts()['notes']) {
                No journal notes here yet. Use <b>Log to journal</b> in Notes to save a clue.
              } @else if (list().length) {
                No matches. <button class="link" type="button" (click)="clearFilters()">Clear filters</button>
              } @else { No entries in this session. }
            </div>
          }
          @if (filtered().length > shown().length) {
            <button class="btn ghost jr-more" type="button" (click)="limit.update(n => n + page)">Show older entries ({{ filtered().length - shown().length }} more)</button>
          }
        </div>
      </section>
    </div>
    }
  `,
})
export class JournalScreen {
  protected readonly game = inject(Game);
  protected readonly filters = FILTERS;
  protected readonly page = PAGE;
  protected readonly fullDate = fullDate;
  protected readonly day = dayLabel;
  protected readonly dur = formatDuration;

  private readonly picked = signal<number | 'all' | null>(null);
  protected readonly filter = signal('all');
  protected readonly text = signal('');
  protected readonly limit = signal(PAGE);
  protected readonly renaming = signal(false);
  private readonly rn = viewChild<ElementRef<HTMLInputElement>>('rn');

  /** Ticks every 30 s so a running session's length stays current. */
  private readonly tick = signal(Date.now());

  constructor() {
    effect(() => {
      const focus = journalFocus();
      if (focus === null) return;
      if (focus === 'notes') {
        this.picked.set(null);
        this.text.set('');
        this.setFilter('notes');
      } else this.pick(focus);
      journalFocus.set(null);
    });
    const t = setInterval(() => this.tick.set(Date.now()), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(t));
    effect(() => { const el = this.rn(); if (el) queueMicrotask(() => { el.nativeElement.focus(); el.nativeElement.select(); }); });
  }

  protected readonly sessions = computed(() => [...this.game.journal().sessions].reverse());

  protected readonly selected = computed<number | 'all'>(() => {
    const p = this.picked();
    const j = this.game.journal();
    if (p === 'all') return 'all';
    if (p !== null && j.sessions.some(s => s.n === p)) return p;
    return this.game.session()?.n ?? j.sessions.at(-1)?.n ?? 'all';
  });

  protected readonly session = computed<Session | null>(() => {
    const n = this.selected();
    return n === 'all' ? null : this.game.journal().sessions.find(s => s.n === n) ?? null;
  });

  protected readonly r = computed(() => { this.tick(); const n = this.selected(); return recap(this.game.journal(), n === 'all' ? null : n); });
  protected readonly spellCount = computed(() => this.r().spells.reduce((n, s) => n + s.count, 0));
  protected readonly spellList = computed(() => this.r().spells.map(s => s.count > 1 ? `${s.name} ×${s.count}` : s.name).join(', '));
  protected readonly realTime = computed(() => realLength(this.r().realDuration));
  protected readonly gameSpan = computed(() => {
    const s = this.session();
    if (!s) return '';
    return s.endedAt !== null ? `${formatClock(s.startedAt)} → ${formatClock(s.endedAt)}` : `From ${formatClock(s.startedAt)}`;
  });

  protected readonly title = computed(() => {
    const s = this.session();
    if (!s) return 'All sessions';
    return `Session ${s.n}${s.title ? ` · ${s.title}` : ''}`;
  });

  protected readonly meta = computed(() => {
    const s = this.session();
    const line = recapLine(this.r());
    if (!s) return `${this.game.journal().sessions.length} sessions · ${line}`;
    return `${dayLabel(s.startedReal)} · ${clockTime(s.startedReal)}–${s.endedReal ? clockTime(s.endedReal) : 'now'} · ${line}`;
  });

  /** Entries of the selected session, newest first. */
  protected readonly list = computed(() => {
    const n = this.selected();
    const all = this.game.journal().entries;
    const out: JournalEntry[] = [];
    for (let i = all.length - 1; i >= 0; i--) if (n === 'all' || all[i].session === n) out.push(all[i]);
    return out;
  });

  protected readonly counts = computed(() => {
    const out: Record<string, number> = { all: this.list().length };
    for (const f of FILTERS) if (f.kinds.length) out[f.id] = this.list().filter(e => f.kinds.includes(e.kind)).length;
    return out;
  });

  protected readonly filtered = computed(() => {
    const f = FILTERS.find(x => x.id === this.filter());
    const q = this.text().trim().toLowerCase();
    return this.list().filter(e =>
      (!f || !f.kinds.length || f.kinds.includes(e.kind))
      && (!q || e.text.toLowerCase().includes(q) || (e.roll?.label.toLowerCase().includes(q) ?? false) || (e.roll?.detail.toLowerCase().includes(q) ?? false)));
  });
  protected readonly shown = computed(() => this.filtered().slice(0, this.limit()));

  private readonly entries = viewChild<ElementRef<HTMLElement>>('entries');
  private resetList(): void {
    this.limit.set(PAGE);
    const list = this.entries()?.nativeElement;
    if (list) list.scrollTop = 0;
  }
  protected clearFilters(): void { this.text.set(''); this.setFilter('all'); }
  protected pick(n: number | 'all'): void {
    this.picked.set(n);
    this.text.set('');
    this.setFilter(this.filter() === 'notes' ? 'notes' : 'all');
    this.renaming.set(false);
  }
  protected setFilter(id: string): void { this.filter.set(id); this.resetList(); }
  protected search(e: Event): void { this.text.set((e.target as HTMLInputElement).value); this.resetList(); }

  protected commit(e: Event): void {
    const s = this.session();
    if (!s || !this.renaming()) return;
    const value = (e.target as HTMLInputElement).value;
    this.renaming.set(false);
    if (value.trim() !== s.title) this.game.renameSession(s.n, value);
  }
  protected cancel(): void { this.renaming.set(false); }

  protected async copyNotes(): Promise<void> {
    const all = this.selected() === 'all';
    const lines = [...this.filtered()].reverse().map(e => {
      const prefix = all ? 'Session ' + e.session + ' · ' : '';
      return prefix + formatClock(e.at) + (e.round ? ' · R' + e.round : '') + ' — ' + e.text;
    });
    const ok = await copyText(lines.join('\n'));
    this.game.toast(ok ? 'Journal notes copied.' : 'Couldn’t reach the clipboard.', ok ? 'good' : 'bad', false, 3000);
  }

  protected async copy(): Promise<void> {
    const n = this.selected();
    const ok = await copyText(recapText(this.game.def().short, this.game.journal(), n === 'all' ? null : n));
    this.game.toast(ok ? 'Recap copied. Paste it into your group chat or notes.' : 'Couldn’t reach the clipboard.', ok ? 'good' : 'bad', false, 3000);
  }

  protected length(s: Session): string {
    return realLength(sessionSeconds(s, this.tick())) || '0 min';
  }
  protected clock(t: number): string { return formatClock(t); }
  protected icon(k: Kind): string { return ICON[k] ?? 'scroll'; }
  protected tone(e: JournalEntry): 'good' | 'bad' | undefined {
    if (e.roll?.nat === 20) return 'good';
    if (e.roll?.nat === 1) return 'bad';
    return e.tone === 'good' || e.tone === 'bad' ? e.tone : undefined;
  }
}
