import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { hasCondition } from '../../../engine/derive';
import { Terrain } from '../../../engine/engine';
import { Game } from '../../game/game';
import { probe } from './probe';

const TERRAIN: { id: Terrain; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'difficult', label: 'Difficult ×2' },
  { id: 'crawl', label: 'Crawl ×2' },
  { id: 'crawl-difficult', label: 'Crawl, difficult ×3' },
  { id: 'climb', label: 'Climb ×2' },
  { id: 'climb-difficult', label: 'Climb, difficult ×3' },
  { id: 'swim', label: 'Swim ×2' },
  { id: 'swim-difficult', label: 'Swim, difficult ×3' },
  { id: 'squeeze', label: 'Squeeze ×2' },
];
/** While prone the engine turns any move into a crawl. */
const PRONE: { id: Terrain; label: string }[] = [
  { id: 'crawl', label: 'Crawling ×2' },
  { id: 'crawl-difficult', label: 'Crawl, difficult ×3' },
];

/** The movement token: feet left, a typed distance (M focuses it), quick −5/−10, terrain, prone. */
@Component({
  selector: '[fg-move-token]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'tok mv', '[class.used]': 'game.moveLeft() === 0' },
  template: `
    <span class="tok-h"><i class="dot"></i>
      @if (prone()) {
        <span class="mv-crawl" title="While prone, every foot costs 2: crawling">Crawling ×2</span>
        <button class="mv-lnk" type="button" [disabled]="!canStand()" [title]="standTitle()" (click)="game.act({ type: 'standUp' })">Stand up</button>
      } @else {
        Movement
      }
      @if (game.settings().keys) {<kbd>M</kbd>}
    </span>
    <div class="feet">
      @if (game.edit()) {
        <label class="mv-edit">Spent <input class="edit-num" type="number" min="0" [value]="c()?.move ?? 0" aria-label="Movement spent this turn" (change)="editSpent($event)"></label>
      } @else {
        <span class="st num">{{ game.moveLeft() }} ft</span>
      }
      <span class="track"><i [style.width.%]="pct()"></i></span>
      <span class="of">of {{ game.moveLimit() }}{{ c()?.dash ? ' · Dash' : '' }}</span>
    </div>
    <form class="mini-btns" (submit)="$event.preventDefault(); typed(feet)">
      <input #feet id="fg-move" class="mv-in num" type="number" min="1" max="999" placeholder="ft" aria-label="Feet to move, then Enter"
        [disabled]="!game.moveLeft()" title="Type feet and press Enter to move" (keydown.escape)="feet.blur()">
      <button type="button" [disabled]="!canMove5()" title="Move 5 ft" (click)="move(5)">−5</button>
      <button type="button" [disabled]="!canMove10()" title="Move 10 ft" (click)="move(10)">−10</button>
      <span class="sp"></span>
      <select class="mv-t" aria-label="Terrain" [title]="'Terrain: ' + terrainLabel()" (change)="setTerrain($event)">
        @for (t of options(); track t.id) { <option [value]="t.id" [selected]="t.id === effective()">{{ t.label }}</option> }
      </select>
    </form>
  `,
})
export class MoveToken {
  protected readonly game = inject(Game);
  protected readonly c = this.game.combat;
  protected readonly terrain = signal<Terrain>('normal');

  protected readonly prone = computed(() => hasCondition(this.game.state(), 'prone'));
  protected readonly options = computed(() => this.prone() ? PRONE : TERRAIN);
  protected readonly effective = computed<Terrain>(() => {
    const t = this.terrain();
    if (!this.prone()) return t;
    return t === 'difficult' || t === 'crawl-difficult' ? 'crawl-difficult' : 'crawl';
  });
  protected readonly terrainLabel = computed(() => this.options().find(t => t.id === this.effective())?.label ?? 'Normal');
  protected readonly pct = computed(() => {
    const lim = this.game.moveLimit();
    return lim ? (this.game.moveLeft() / lim) * 100 : 0;
  });
  /** What standing up costs, as the engine charges it. */
  private readonly stand = computed(() => probe(this.game.def(), this.game.state(), { type: 'standUp' }));
  protected readonly canStand = computed(() => this.stand().ok);
  protected readonly standCost = computed(() => {
    const s = this.game.state();
    const p = this.stand();
    return p.ok ? (p.state.combat?.move ?? 0) - (s.combat?.move ?? 0) : Math.floor(this.game.speed() / 2);
  });
  protected readonly standTitle = computed(() => {
    const p = this.stand();
    return p.ok ? `Standing up costs half your speed: ${this.standCost()} ft` : p.error ?? '';
  });

  protected setTerrain(e: Event): void { this.terrain.set((e.target as HTMLSelectElement).value as Terrain); }

  protected readonly canMove5 = computed(() => this.canMove(5));
  protected readonly canMove10 = computed(() => this.canMove(10));

  private canMove(feet: number): boolean {
    return probe(this.game.def(), this.game.state(), { type: 'move', feet, terrain: this.effective() }).ok;
  }

  protected move(feet: number): boolean {
    return this.game.act({ type: 'move', feet, terrain: this.effective() }, { quiet: true });
  }

  protected typed(el: HTMLInputElement): void {
    const v = Number(el.value);
    if (!el.value.trim()) return;
    if (!(v > 0)) { this.game.toast('Enter a distance in feet.', 'bad'); return; }
    if (this.move(v)) { el.value = ''; el.blur(); }
  }

  protected editSpent(e: Event): void {
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v)) this.game.act({ type: 'editMove', spent: v }, { quiet: true });
  }
}
