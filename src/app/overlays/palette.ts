import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, signal, viewChild } from '@angular/core';
import { Hit, Wiki, sourceLabel, resultLabel } from '../game/wiki';
import { Game } from '../game/game';
import { Command, commands, contextOf, rank, remember } from '../game/commands';
import { Icon } from '../ui/ui';

/** Recently run command ids, most recent first, kept for the app session (shared with the HUD). */
export const RECENT: string[] = [];

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

type Line = { key: string; header: string; cmd?: undefined; index?: undefined } | { key: string; header?: undefined; cmd: Command; index: number };
type Part = { text: string; mark: boolean };

/** ⌘K: one box for spells, attacks, actions, rolls, items, time, settings and corrections. */
@Component({
  selector: 'fg-palette',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    <div class="scrim" (click)="game.close()"></div>
    <div class="dlg pal" role="dialog" aria-modal="true" aria-label="Command palette">
      <div class="pal-in">
        <fg-icon name="search" />
        <input #q id="pal-q" type="text" autocomplete="off" spellcheck="false" [placeholder]="scope() === 'Wiki' ? 'Find a spell, creature, item or rule…' : scope() === 'Actions' ? 'Cast, roll or switch sessions…' : 'Search actions, sessions and wiki…'"
          aria-label="Command" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list"
          [attr.aria-activedescendant]="selIndex() >= 0 ? 'pal-it-' + selIndex() : null"
          [value]="query()" (input)="onInput($event)" (keydown)="onKey($event)">
        @if (game.window === 'main') {
          <div class="seg pal-scope" role="group" aria-label="Search in">
            @for (option of scopes; track option) {
              <button type="button" [attr.aria-pressed]="scope() === option" (click)="setScope(option)">{{option}}</button>
            }
          </div>
        }
        <button class="ib" type="button" aria-label="Close command palette" title="Close (Esc)" (click)="game.close()"><fg-icon name="x" /></button>
      </div>
      <div class="pal-body">
        <div #list class="pal-list" id="pal-list" role="listbox" aria-label="Commands">
          @for (l of lines(); track l.key) {
            @if (l.cmd; as c) {
              <button type="button" role="option" tabindex="-1" class="pal-it" [id]="'pal-it-' + l.index"
                [class.sel]="l.index === selIndex()" [class.off]="!!c.disabled" [attr.aria-selected]="l.index === selIndex()" [attr.aria-disabled]="!!c.disabled"
                [title]="c.disabled ?? ''" (click)="click(l.index)" (dblclick)="run(c)">
                <fg-icon [name]="c.icon" />
                <span class="t"><b>@for (p of parts(c.title); track $index) {@if (p.mark) {<mark>{{ p.text }}</mark>} @else {<span>{{ p.text }}</span>}}</b>@if (c.detail) {<span class="d">{{ c.detail }}</span>}</span>
                @if (l.index === selIndex() && !c.disabled) { <kbd>⏎</kbd> }
              </button>
            } @else {
              <div class="pal-g" role="presentation">{{ l.header }}</div>
            }
          } @empty {
            <div class="pal-g pal-none">{{pending() ? "Searching the wiki…" : scope() === 'Wiki' && !lookup() ? "Type at least two characters to search the wiki." : "No matches. Try a shorter name or check the spelling."}}</div>
          }
        </div>
        @if (selected(); as p) {
          <div class="pal-pv" aria-live="polite">
            <span class="eb">{{ p.eyebrow }}</span>
            <h4>{{ heading(p) }}</h4>
            @if (p.group === 'Wiki') {
              @for (hit of matches(); track hit.id) {
                @if (p.id === 'wiki:' + hit.id) {
                  <div class="wiki-preview" [attr.data-entry]="hit.id">{{hit.preview}}</div>
                }
              }
            }
            @if (p.disabled) { <p class="pal-why"><fg-icon name="lock" s /><span>{{ p.disabled }}</span></p> }
            @if (p.rows.length) {
              <dl>@for (r of p.rows; track $index) {<dt>{{ r[0] }}</dt><dd>{{ r[1] }}</dd>}</dl>
            }
            <div class="go">
              <button class="btn pri" type="button" [disabled]="!!p.disabled" (click)="run(p)">{{ p.disabled ? 'Unavailable' : p.go }}<kbd>⏎</kbd></button>
              <span>{{ hint(p) }}</span>
            </div>
          </div>
        } @else {
          <div class="pal-pv">
          @if (scope() === 'Wiki') {
            <p class="hint">Search any edition or pin pages in the wiki to keep them here.</p>
            <button type="button" class="btn" (click)="openWiki()">Browse wiki →</button>
          } @else { <p class="hint">Type to search. Quick commands: <code>-12</code> damage, <code>+7</code> heal, <code>t8</code> temporary HP, <code>2d6+3</code> roll, <code>+1h</code> wait, <code>note …</code> journal.</p> }
          </div>
        }
      </div>
      <div class="pal-foot">
        @if (game.window === 'main' && scope() !== 'Actions') {
          <select #rules class="inp" aria-label="Wiki edition" [value]="edition() ?? ''" (change)="setEdition(rules.value)">
            <option value="">All editions</option>
            <option value="2014">2014 rules</option>
            <option value="2024">2024 rules</option>
            <option value="0">General</option>
          </select>
        }
        @if (pending()) { <span role="status">Searching wiki…</span> }
        @else if (wiki.error()) { <span>Wiki unavailable · Commands still work</span> }
        @else if (lookup() && matches().length) {
          <button class="link" (click)="openWiki()">All {{total().toLocaleString()}} wiki results →</button>
        } @else {
          <span><code>-12</code>damage</span><span><code>+7</code>heal</span><span><code>2d6</code>roll</span>
        }
        <span class="nav-k"><span><kbd>↑</kbd> <kbd>↓</kbd> move</span><span><kbd>⏎</kbd> {{selected()?.group === 'Wiki' ? 'open' : 'run'}}</span></span>
      </div>
    </div>
  `,
})
export class Palette {
  protected readonly game = inject(Game);
  private readonly input = viewChild.required<ElementRef<HTMLInputElement>>('q');
  private readonly list = viewChild<ElementRef<HTMLElement>>('list');

  protected readonly query = signal(initialQuery(this.game));
  /** Id of the item the user moved to; null = first available. */
  private readonly selId = signal<string | null>(null);

  private readonly ctx = computed(() => contextOf(this.game));
  private readonly all = computed(() => commands(this.ctx()));
  protected readonly wiki = inject(Wiki);
  protected readonly edition = signal(this.wiki.edition());

  protected setEdition(value: string): void {
    this.edition.set(value === '' ? null : Number(value));
    this.completed.set('');
    this.setScope(this.scope());
  }

  protected readonly scopes = ['All', 'Actions', 'Wiki'] as const;
  protected readonly scope = signal<typeof this.scopes[number]>('All');

  protected setScope(scope: typeof this.scopes[number]): void {
    this.scope.set(scope);
    this.selId.set(null);
    this.queued = false;
    this.input().nativeElement.focus();
    this.list()?.nativeElement.scrollTo(0, 0);
  }

  protected readonly matches = signal<Hit[]>([]);
  protected readonly total = signal(0);
  private readonly completed = signal('');
  protected readonly lookup = computed(() => {
    const q = this.query().trim();
    if (this.game.window === 'hud' || this.scope() === 'Actions' || q.length < 2) return '';
    if (this.scope() === 'Wiki') return q;
    return /^[+−-]?\d|^(cast|roll|attack|use|equip|unequip|note|r)\s/i.test(q) ? '' : q;
  });
  protected readonly pending = computed(() => !!this.lookup() && !this.wiki.error() && this.completed() !== this.lookup());
  private queued = false;

  /** Immediate shortcuts need neither a query nor a loaded worker. */
  private readonly shortcuts = computed((): Command[] => {
    const pages = this.wiki.pins().filter(p => this.edition() == null || this.edition() === p.edition);
    const pinned = pages.map((page, index): Command => ({
      id: 'pin:' + index, group: 'Wiki', icon: 'pin', title: page.name, main: true,
      detail: sourceLabel(page), eyebrow: 'Pinned · ' + page.kind, keywords: '', go: 'Open in Wiki',
      rows: [['Edition', sourceLabel(page)], ...(page.context ? [['Section', page.context] as [string, string]] : [])],
      run: () => { this.wiki.showPins(page); this.game.go('wiki'); },
    }));
    if (this.scope() === 'Wiki') return pinned;
    const destinations = ['go:play', 'go:spells', 'go:wiki', 'go:journal', 'go:library']
      .map(id => this.all().find(c => c.id === id)!)
      .filter(c => c.id !== 'go:' + this.game.screen());
    return [...pinned.slice(0, 4), ...destinations];
  });

  protected readonly items = computed(() => {
    const actions = this.scope() === 'Wiki' ? [] : rank(this.all(), this.ctx(), this.query(), RECENT);
    if (!this.query().trim() && this.game.window === 'main' && this.scope() !== 'Actions') {
      const first = this.shortcuts();
      const ids = new Set(first.map(c => c.id));
      return [...first, ...actions.filter(c => !ids.has(c.id))];
    }
    if (this.pending() || !this.lookup() || this.wiki.error()) return actions;
    const hits = this.matches();
    const pages = hits.map((hit): Command => ({
      id: 'wiki:' + hit.id, group: 'Wiki', icon: 'book', title: hit.name,
      detail: hit.kind + ' · ' + resultLabel(hit, this.edition()) + (hit.context ? ' · ' + hit.context : hit.page && (this.edition() != null || hit.editions?.length === 1) ? ' · p. ' + hit.page : ''), main: true,
      eyebrow: hit.kind + ' · ' + sourceLabel(hit) + (hit.page ? ' · p. ' + hit.page : ''),
      rows: [], keywords: '', go: 'Open in Wiki', run: () => this.openWiki(hit.id),
    }));
    const q = this.query().trim().toLowerCase();
    const top = actions[0];
    const direct = this.directAction(top) || (top?.group === 'Rest & time' && q === 'rest');
    const split = hits[0]?.titleMatch && !direct ? 0 : Math.min(3, actions.length);
    return [...actions.slice(0, split), ...pages, ...actions.slice(split)];
  });

  protected openWiki(id: number | null = null): void {
    this.wiki.open(this.query().trim(), id, this.edition());
    this.game.go('wiki');
  }

  protected readonly lines = computed<Line[]>(() => {
    const out: Line[] = [];
    let group = '';
    this.items().forEach((cmd, index) => {
      if (cmd.group !== group) { group = cmd.group; out.push({ key: `g:${index}:${group}`, header: cmd.id.startsWith('pin:') ? 'Pinned wiki pages' : group }); }
      out.push({ key: `c:${index}:${cmd.id}`, cmd, index });
    });
    return out;
  });

  protected readonly selIndex = computed(() => {
    const items = this.items();
    const id = this.selId();
    let i = id ? items.findIndex(c => c.id === id) : -1;
    if (i < 0) i = items.findIndex(c => !c.disabled);
    if (i < 0 && items.length) i = 0;
    return i;
  });
  protected readonly selected = computed(() => this.items()[this.selIndex()] ?? null);

  constructor() {
    effect(cleanup => {
      const query = this.lookup();
      const edition = this.edition();
      if (!query || this.wiki.error()) {
        this.matches.set([]);
        this.completed.set('');
        if (this.wiki.error()) this.finishQueued();
        return;
      }
      let cancel = () => {};
      const timer = setTimeout(() => {
        cancel = this.wiki.request({ query, edition, palette: true }, results => {
          if (this.lookup() !== query || this.edition() !== edition) return;
          this.matches.set(results.hits);
          this.total.set(results.count);
          this.completed.set(query);
          this.finishQueued();
        });
      }, 65);
      cleanup(() => { clearTimeout(timer); cancel(); });
    });
    afterNextRender(() => {
      const el = this.input().nativeElement;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }

  private finishQueued(): void {
    if (!this.queued || this.game.overlay()?.kind !== 'palette') return;
    this.queued = false;
    const selected = this.selected();
    // Never spend a resource or roll just because a delayed wiki search finished.
    if (selected && (selected.group === 'Wiki' || selected.group === 'Go to' || selected.id.startsWith('session:resume:'))) {
      this.run(selected);
    }
  }

  protected onInput(e: Event): void {
    this.queued = false;
    this.query.set((e.target as HTMLInputElement).value);
    this.selId.set(null);
    this.list()?.nativeElement.scrollTo({ top: 0 });
  }

  private directAction(c: Command | null): boolean {
    if (!c) return false;
    const q = this.query().trim().toLowerCase();
    if (c.group === 'Session' && (q.includes('session') || c.id.startsWith('session:resume:') && c.title.toLowerCase().endsWith(' · ' + q))) return true;
    return c.group === 'Quick' || c.title.toLowerCase().replace(/^roll /, '') === q;
  }

  protected onKey(e: KeyboardEvent): void {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      this.move(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (this.pending() && !this.selId() && !this.directAction(this.selected())) { this.queued = true; return; }
      this.run(this.selected());
    }
  }

  /** Move the highlight, skipping unavailable commands. */
  private move(step: 1 | -1): void {
    this.queued = false;
    const items = this.items();
    for (let i = this.selIndex() + step; i >= 0 && i < items.length; i += step) {
      if (items[i].disabled) continue;
      this.selId.set(items[i].id);
      document.getElementById(`pal-it-${i}`)?.scrollIntoView({ block: 'nearest' });
      return;
    }
  }

  protected click(index: number): void {
    const c = this.items()[index];
    if (!c) return;
    // A second click on the highlighted command runs it; the first one shows its preview.
    this.queued = false;
    if (c.group === 'Wiki') { this.run(c); return; }
    if (index === this.selIndex() && !c.disabled) { this.run(c); return; }
    this.selId.set(c.id);
    this.input().nativeElement.focus();
  }

  protected run(c: Command | null): void {
    if (!c || c.disabled) return;
    if (c.group !== 'Wiki' && !c.id.startsWith('session:resume:')) remember(RECENT, c.id);
    this.game.close();
    c.run(this.game);
  }

  protected heading(c: Command): string { return c.title.replace(/^(?:Cast|Roll) /, '').replace(/^Attack: /, ''); }

  /** Footer note: only promise undo for changes the undo stack actually holds. */
  protected hint(c: Command): string {
    if (c.id === 'quick:note') return 'Saved in the session journal';
    if (c.main || c.group === 'Go to' || c.group === 'Settings' || c.group === 'Session' || c.id.startsWith('mode:')) return '';
    if (c.group === 'Rolls' || c.id === 'quick:dice' || c.id === 'roll:death') return 'Logged to the journal';
    return `${MAC ? '⌘Z' : 'Ctrl+Z'} undoes it`;
  }

  /** Title split around the first word that starts with the query's first word, for <mark>. */
  protected parts(title: string): Part[] {
    const q = this.query().trim();
    const first = q.replace(/^(?:r|roll)\s+/i, '').split(/\s+/)[0]?.replace(/[^a-z0-9]/gi, '') ?? '';
    if (!first || /^[+\-−\d]/.test(q)) return [{ text: title, mark: false }];
    const m = new RegExp(`(^|[\\s(:’'-])(${first})`, 'i').exec(title);
    if (!m) return [{ text: title, mark: false }];
    const start = m.index + m[1].length;
    return [
      { text: title.slice(0, start), mark: false },
      { text: title.slice(start, start + m[2].length), mark: true },
      { text: title.slice(start + m[2].length), mark: false },
    ].filter(p => p.text);
  }
}

function initialQuery(g: Game): string {
  const o = g.overlay();
  return o?.kind === 'palette' ? o.query ?? '' : '';
}
