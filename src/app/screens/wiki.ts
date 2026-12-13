import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, signal, viewChild, Pipe, PipeTransform } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Game } from '../game/game';
import { Article, Hit, Wiki, resultLabel } from '../game/wiki';
import { Icon } from '../ui/ui';

@Pipe({ name: 'wikiParts' })
class WikiParts implements PipeTransform {
  transform(value: string, pattern: RegExp | null): string[] {
    return pattern ? value.split(pattern) : [value];
  }
}

@Component({
  selector: 'fg-wiki',
  imports: [Icon, WikiParts, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './wiki.css',
  template: `
    <header>
      <button class="btn" type="button" (click)="returnToBoard()" title="Return to the previous screen (Esc)">← Back <kbd>esc</kbd></button>
      <h2>Wiki</h2>
      <label class="searchbox"><fg-icon name="search" /><input #search class="inp" type="search" [placeholder]="wiki.pinnedOnly() ? 'Search pinned pages…' : 'Find a spell, creature, item or rule…'" aria-label="Search wiki"
        [value]="query()" (input)="filter(query, search.value)" (keydown.arrowdown)="move($event, 1)" (keydown.arrowup)="move($event, -1)"></label>
      <button type="button" class="btn pins" [attr.aria-pressed]="wiki.pinnedOnly()" (click)="togglePins()">
        <fg-icon name="pin" s />Pinned {{wiki.pins().length}}
      </button>
      <a target="_blank" rel="noopener noreferrer" [href]="beyond()">D&amp;D Beyond ↗</a>
    </header>
    <div class="filters">
      <div class="seg" role="group" aria-label="Quick filters">
        @for (kind of ['Spells', 'Monsters', 'Items', 'Conditions', 'Rules']; track kind) {
          <button [attr.aria-pressed]="category() === kind" (click)="filter(category, category() === kind ? '' : kind)">{{kind}}</button>
        }
      </div>
      <select #rules class="inp rules" aria-label="Wiki edition" [value]="edition() ?? ''" (change)="setEdition(rules.value)">
        <option value="">All editions</option>
        <option value="2014">2014 rules</option>
        <option value="2024">2024 rules</option>
        <option value="0">General</option>
      </select>
      <select #kind class="inp" aria-label="Category" (change)="filter(category, kind.value)" [value]="category()">
        <option value="">{{wiki.pinnedOnly() ? 'All categories' : 'All except adventures'}}</option>
        @for (c of categories(); track c) { <option [selected]="category() === c">{{c}}</option> }
      </select>
      <select #book class="inp" aria-label="Source" (change)="filter(source, book.value)" [value]="source()">
        <option value="">All sources</option>
        @for (pair of books(); track pair[0]) { <option [value]="pair[0]" [selected]="source() === pair[0]">{{pair[1]}} · {{pair[0]}}</option> }
      </select>
      <button class="link" type="button" (click)="reset()">Reset</button>
    </div>
    @if (error()) {
      <div class="blank" role="alert">
        <fg-icon name="book" /><h3>Offline wiki unavailable</h3>
        <p>You can still search D&amp;D Beyond online or use the spellbook and character sheet.</p>
        <p>To include the offline index, run <code>npm run wiki</code> before building Field Guide.</p>
        <button class="btn" (click)="game.go('spells')">Open spellbook</button>
      </div>
    } @else if (!categories().length) {
      <p role="status">Opening the offline wiki…</p>
    } @else {
      <div class="workspace">
        <div class="results">
          <div class="pager">
            <span role="status">{{busy() ? 'Searching…' : count() ? (offset()+1) + '–' + (offset()+hits().length) + ' of ' + count().toLocaleString() : 'No results'}}</span>
            <button aria-label="Previous results" [disabled]="busy() || !offset()" (click)="page(-50)">‹</button>
            <button aria-label="Next results" [disabled]="busy() || offset()+50 >= count()" (click)="page(50)">›</button>
          </div>
          <div #list class="list">
            @for (hit of hits(); track hit.id) {
              <button type="button" [attr.aria-current]="wiki.pinnedOnly() ? article()?.id === hit.id : article()?.topic === hit.topic" (click)="selectResult(hit)">
                <b>{{hit.name}}</b>
                <small>{{hit.kind}} · {{resultLabel(hit, edition())}}</small>
                @if (hit.context) { <small class="path" [title]="hit.context">{{hit.context}}</small> }
              </button>
            } @empty { @if (!busy()) { <p>{{wiki.pinnedOnly() ? 'No pinned results' : 'No matches'}}</p> } }
          </div>
        </div>
        <article #reader tabindex="0" aria-label="Wiki entry">
          @if (article(); as a) {
            @if (trail().length) {
              <button type="button" class="link back" (click)="back()">← Back to {{trail().at(-1)?.name}}</button>
            }
            <div class="meta">
              <small>{{a.kind}} · {{a.edition ? a.edition + ' rules' : 'General'}} @if (a.page) { · p. {{a.page}} }</small>
              <button class="btn pin" type="button" [attr.aria-pressed]="wiki.isPinned(a)" [disabled]="busy()"
                [title]="wiki.isPinned(a) ? 'Remove this version from pinned pages' : 'Keep this version in Pinned and the command palette'"
                (click)="wiki.togglePin(a)"><fg-icon name="pin" s />{{wiki.isPinned(a) ? 'Pinned' : 'Pin'}}</button>
              @if (a.variants.length > 1) {
                <select class="inp" aria-label="Page version" title="Switch edition or source" #version (change)="choose(+version.value)">
                  @for (v of a.variants; track v.id) {
                    <option [value]="v.id" [selected]="v.id === a.id">{{v.edition || 'General'}} · {{v.source}} @if (v.page) { · p. {{v.page}} }</option>
                  }
                </select>
              }
            </div>
            <h2>{{a.name}}</h2>
            <div class="by">{{a.book}} @if (a.year && !a.book.includes('(' + a.year + ')')) { · Published {{a.year}} }</div>
            @if (a.parent != null) {
              <button class="link context" (click)="follow(a.parent)">↑ {{a.context}}</button>
            } @else if (a.context) { <div class="by">{{a.context}}</div> }
            <ng-template #highlight let-value>
              @for (part of value | wikiParts:pattern(); track $index) {
                @if ($odd) { <mark>{{part}}</mark> } @else {<span>{{part}}</span>}
              }
            </ng-template>
            <div class="copy">
              @for (block of a.blocks; track $index) {
                @if (block.heading) {
                  <h3 [attr.aria-level]="3 + (block.depth || 0)" [class.sub]="block.depth">
                    <ng-container *ngTemplateOutlet="highlight; context: {$implicit:block.heading}" />
                  </h3>
                }
                @if (block.text) {
                  <p><ng-container *ngTemplateOutlet="highlight; context: {$implicit:block.text}" /></p>
                }
                @if (block.quote) {
                  <blockquote><ng-container *ngTemplateOutlet="highlight; context: {$implicit:block.quote}" /></blockquote>
                }
                @if (block.facts) {
                  <dl class="facts">
                    @for (fact of block.facts; track $index) {
                      <dt>{{fact[0]}}</dt><dd><ng-container *ngTemplateOutlet="highlight; context: {$implicit:fact[1]}" /></dd>
                    }
                  </dl>
                }
                @if (block.scores) {
                  <dl class="scores">
                    @for (score of block.scores; track $index) {
                      <div><dt>{{abilities[$index]}}</dt><dd>{{score}}</dd></div>
                    }
                  </dl>
                }
                @if (block.list) {
                  <ul>@for (item of block.list; track $index) {
                    <li><ng-container *ngTemplateOutlet="highlight; context: {$implicit:item}" /></li>
                  }</ul>
                }
                @if (block.table) {
                  <div class="table-scroll"><table>
                    @if (block.columns?.join('')) {
                      <thead><tr>@for (column of block.columns; track $index) { <th scope="col">{{column}}</th> }</tr></thead>
                    }
                    <tbody>@for (row of block.table; track $index) {
                      <tr>@for (cell of row; track $index) {
                        <td><ng-container *ngTemplateOutlet="highlight; context: {$implicit:cell}" /></td>
                      }</tr>
                    }</tbody>
                  </table></div>
                }
                @if (block.links) {
                  <nav>
                    <h3>{{block.label}}</h3>
                    @for (link of block.links; track $index) {
                      <button class="link" (click)="follow(link[1])">{{link[0]}} →</button>
                    }
                  </nav>
                }
              }
              @if (a.previous != null || a.next != null) {
                <div class="meta">
                  @if (a.previous != null) { <button class="link" (click)="follow(a.previous)">← Previous page</button> }
                  @if (a.next != null) { <button class="link" (click)="follow(a.next)">Next page →</button> }
                </div>
              }
            </div>
            <details>
              <summary>Sources and credits</summary>
              <p>Offline text adapted from <a href="https://5e.tools/" target="_blank" rel="noopener">5etools</a> and the <a href="https://www.dndbeyond.com/srd" target="_blank" rel="noopener">D&amp;D Beyond SRDs</a>. Formatting and tables simplified. Search “Credits &amp; licenses” for the 5etools license.</p>
              <p>This work includes material taken from the System Reference Document 5.1 (“SRD 5.1”) by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.</p>
              <p>This work includes material from the System Reference Document 5.2.1 (“SRD 5.2.1”) by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.</p>
            </details>
          } @else if (!busy()) {
            <div class="blank">
              @if (wiki.pinnedOnly() && !wiki.pins().length) {
                <fg-icon name="pin" /><h3>Keep frequently used rules here</h3>
                <p>Open a page and choose Pin to save that edition. Your pins also appear in the command palette.</p>
                <button type="button" class="btn" (click)="reset()">Browse the wiki</button>
              } @else {
                <fg-icon name="search" /><h3>No matching pages</h3>
                <p>Try fewer words or broaden your search.</p>
                @if (category() || source() || edition() != null || wiki.pinnedOnly()) {
                  <button type="button" class="btn" (click)="clearFilters()">Search all sources and editions</button>
                } @else {
                  <button type="button" class="btn" (click)="reset()">Clear search</button>
                }
              }
            </div>
          }
        </article>
      </div>
    }
  `,
})
export class WikiScreen {
  readonly game = inject(Game);
  readonly wiki = inject(Wiki);
  readonly query = this.wiki.query;
  readonly category = this.wiki.category;
  readonly source = this.wiki.source;
  readonly categories = this.wiki.categories;
  readonly books = this.wiki.books;
  readonly hits = signal<Hit[]>([]);
  readonly article = signal<Article | null>(null);
  readonly count = signal(0);
  readonly busy = signal(true);
  readonly error = this.wiki.error;
  readonly offset = this.wiki.offset;
  readonly resultLabel = resultLabel;
  readonly abilities = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'];
  readonly edition = this.wiki.edition;
  readonly trail = signal<{ id: number; name: string; scroll: number }[]>([]);
  readonly beyond = computed(() => 'https://www.dndbeyond.com/search?q=' + encodeURIComponent(this.query().trim()));
  readonly pattern = computed(() => {
    const q = this.query().trim();
    const words = [...new Set(q.split(/\s+/))].filter(w => w.length >= 2).sort((a,b) => b.length - a.length);
    return q.length >= 3 && words.length ? new RegExp('(' + words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi') : null;
  });
  private readonly search = viewChild.required<ElementRef<HTMLInputElement>>('search');
  private readonly reader = viewChild<ElementRef<HTMLElement>>('reader');
  private readonly list = viewChild<ElementRef<HTMLElement>>('list');
  private cancel = () => {};

  constructor() {
    afterNextRender(() => this.search().nativeElement.select());
    inject(DestroyRef).onDestroy(() => this.cancel());
    effect(cleanup => {
      this.wiki.revision();
      const request = { pins: this.wiki.pinnedOnly() ? this.wiki.pins() : undefined, query: this.query(), category: this.category(), edition: this.edition(), source: this.source(), offset: this.offset() };
      this.busy.set(true);
      this.cancel();
      const timer = setTimeout(() => {
        this.cancel = this.wiki.request({ ...request, selected: this.wiki.selected() }, data => {
          this.hits.set(data.hits);
          this.count.set(data.count);
          this.busy.set(false);
          this.list()?.nativeElement.scrollTo(0,0);
          this.trail.set([]);
          this.show(data.article);
        });
      }, 80);
      cleanup(() => clearTimeout(timer));
    });
  }

  private show(article: Article | null, scroll?: number): void {
    this.article.set(article);
    if (!this.trail().length) this.wiki.selected.set(article?.id ?? null);
    this.reader()?.nativeElement.scrollTo(0,0);
    requestAnimationFrame(() => {
      this.list()?.nativeElement.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
      if (scroll != null) this.reader()?.nativeElement.scrollTo(0, scroll);
      else if (!article?.name.toLowerCase().includes(this.query().trim().toLowerCase())) this.reader()?.nativeElement.querySelector('mark')?.scrollIntoView({ block: 'nearest' });
    });
  }

  filter(field: typeof this.query, value: string): void {
    field.set(value);
    this.offset.set(0);
    this.wiki.selected.set(null);
  }

  page(delta: number): void {
    this.offset.update(n => n + delta);
    this.wiki.selected.set(null);
  }

  setEdition(value: string): void {
    this.edition.set(value === '' ? null : Number(value));
    this.offset.set(0);
    this.wiki.selected.set(null);
  }

  returnToBoard(): void {
    if (this.game.backStack().length) this.game.navigate('back');
    else this.game.go('play');
  }

  clearFilters(): void {
    this.wiki.open(this.query());
    this.search().nativeElement.focus();
  }

  togglePins(): void {
    if (this.wiki.pinnedOnly()) this.reset();
    else this.wiki.showPins();
    this.search().nativeElement.focus();
  }

  reset(): void {
    this.wiki.open('');
    this.search().nativeElement.focus();
  }

  selectResult(hit: Hit): void {
    if (this.busy()) return;
    this.trail.set([]);
    this.choose(hit.id);
  }

  follow(id: number): void {
    const current = this.article();
    if (!current || this.busy()) return;
    const scroll = this.reader()?.nativeElement.scrollTop ?? 0;
    this.trail.update(history => [...history, { id: current.id, name: current.name, scroll }]);
    this.choose(id, 0);
  }

  back(): void {
    const last = this.trail().at(-1);
    if (!last || this.busy()) return;
    this.trail.update(history => history.slice(0, -1));
    this.choose(last.id, last.scroll);
  }

  choose(id: number, scroll?: number): void {
    if (this.busy()) return;
    this.cancel();
    this.cancel = this.wiki.request({ article: id }, data => this.show(data.article, scroll));
  }

  move(event: Event, step: number): void {
    event.preventDefault();
    const i = this.hits().findIndex(h => this.wiki.pinnedOnly() ? h.id === this.article()?.id : h.topic === this.article()?.topic) + step;
    const hit = this.hits()[i];
    if (!hit) return;
    this.selectResult(hit);
    this.list()?.nativeElement.children[i]?.scrollIntoView({ block: 'nearest' });
  }
}
