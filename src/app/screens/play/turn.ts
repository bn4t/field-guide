import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { CONDITIONS, INCAPACITATING } from '../../../engine/core';
import { Game } from '../../game/game';
import { Icon } from '../../ui/ui';
import { OtherActions } from './actions';
import { CombatBar, ReadiedPanel } from './combat-bits';
import { DeathPanel } from './death';
import { situation } from './format';
import { MoveToken } from './movement';
import { OptCards } from './option-cards';
import { OptCtx, OptMode, Resolving, bestTitle, buildOptions, pickTop, reactionSummary, sortAll } from './options';

const GROUPS = [
  ['suggested', 'Suggested'], ['attacks', 'Attacks'], ['spells', 'Spells'],
  ['abilities', 'Abilities & items'], ['basic', 'Basic actions'], ['all', 'All'],
] as const;
type OptionGroup = typeof GROUPS[number][0];

/** Your turn in combat: four tokens, ranked options, everything else one click away. */
@Component({
  selector: '[fg-play-turn]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, OtherActions, CombatBar, ReadiedPanel, DeathPanel, MoveToken, OptCards],
  host: { style: 'display: contents' },
  template: `
    <div fg-play-death></div>
    <div fg-combat-bar></div>
    <div class="hd">
      <h2>{{ game.dead() ? 'Dead' : game.dying() ? 'Your turn · death save' : game.down() ? 'Your turn · down' : 'Your turn' }}</h2>
      <p [title]="line()">{{ line() }}</p>
      <div class="act">
        <button class="btn lg" type="button" title="Resolve an incoming attack" (click)="game.open({ kind: 'attack' })"><fg-icon name="shield" s />I’m hit@if (game.settings().keys) {<kbd>H</kbd>}</button>
        <button class="btn lg pri" type="button" (click)="game.act({ type: 'endTurn' })">End turn@if (game.settings().keys) {<kbd>E</kbd>}</button>
      </div>
    </div>

    @if (!game.down()) {
      @if (incap(); as why) { <div class="notice bad"><fg-icon name="warn" s />{{ why }}</div> }

      <div class="economy">
        <button class="tok" type="button" [class.used]="!t()?.action" [attr.aria-pressed]="!!c()?.action" (click)="game.toggleToken('action')">
          <span class="tok-h"><i class="dot"></i>Action@if (game.settings().keys) {<kbd>A</kbd>}</span>
          <span class="st">@if (c()?.action) {<fg-icon name="check" s />{{ c()?.surprised ? 'Surprised' : 'Used' }}} @else if (!t()?.action) {Can’t act} @else {Available}</span>
          <span class="sb" [title]="c()?.lastAction ?? ''">{{ c()?.action ? (c()?.lastAction ?? 'Spent') : 'Cast, attack, dash, help' }}</span>
        </button>
        <button class="tok" type="button" [class.used]="!t()?.bonus" [attr.aria-pressed]="!!c()?.bonus" (click)="game.toggleToken('bonus')">
          <span class="tok-h"><i class="dot"></i>Bonus action@if (game.settings().keys) {<kbd>B</kbd>}</span>
          <span class="st">@if (c()?.bonus) {<fg-icon name="check" s />{{ c()?.surprised ? 'Surprised' : 'Used' }}} @else if (!t()?.bonus) {Can’t act} @else {Available}</span>
          <span class="sb" [title]="bonusHint()">{{ c()?.bonus ? (c()?.lastBonus ?? 'Spent') : bonusHint() }}</span>
        </button>
        <div fg-move-token></div>
        <button class="tok react" type="button" [class.used]="!t()?.reaction" [attr.aria-pressed]="!!c()?.reaction" (click)="game.toggleToken('reaction')">
          <span class="tok-h"><i class="dot"></i>Reaction@if (game.settings().keys) {<kbd>R</kbd>}</span>
          <span class="st">@if (c()?.reaction) {<fg-icon name="check" s />Used} @else if (!t()?.reaction) {Can’t react} @else {Ready}</span>
          <span class="sb" [title]="c()?.reaction ? 'Back at the start of your next turn' : reactHint()">{{ c()?.reaction ? (c()?.lastReaction ?? 'Back at your next turn') : reactHint() }}</span>
        </button>
      </div>

      <div class="turn-groups" role="group" aria-label="Turn options">
        @for (group of groups; track group[0]) {
          <button type="button" [attr.aria-pressed]="category() === group[0]" (click)="category.set(group[0])">{{ group[1] }}</button>
        }
      </div>
      <fg-opt-cards [opts]="shown()" [empty]="emptyText()" />
      <div fg-readied></div>
      @if (category() === 'basic' || category() === 'suggested' || category() === 'all') {
        <div class="sl">Basic actions &amp; cover<span>Unspent: {{ unspent() }}</span></div>
        <div fg-play-actions></div>
      }
    }
  `,
})
export class TurnBoard {
  protected readonly game = inject(Game);
  protected readonly c = this.game.combat;
  protected readonly t = this.game.turn;
  protected readonly groups = GROUPS;
  protected readonly category = signal<OptionGroup>('suggested');
  private readonly resolving = signal<Resolving | null>(null);
  private readonly round = computed(() => this.game.combat()?.round ?? 0);

  constructor() {
    // Follow-up rolls belong to the turn they were made in.
    effect(() => { this.round(); this.game.activeId(); untracked(() => this.resolving.set(null)); });
  }

  private ctx(mode: OptMode): OptCtx {
    return { game: this.game, def: this.game.def(), s: this.game.state(), mode, resolving: this.resolving(), resolve: r => this.resolving.set(r) };
  }

  protected readonly opts = computed(() => buildOptions(this.ctx('turn')));
  private readonly reactOpts = computed(() => buildOptions({ ...this.ctx('react'), resolving: null }));
  protected readonly shown = computed(() => {
    const group = this.category();
    if (group === 'basic') return [];
    if (group === 'suggested') return pickTop(this.opts());
    return sortAll(this.opts().filter(o => group === 'all' || o.category === group));
  });

  protected readonly line = computed(() => situation(this.game.def(), this.game.state()) || this.game.def().turnHints.action);
  protected readonly bonusHint = computed(() => bestTitle(this.opts(), 'bonus') ?? 'Nothing needs it right now');
  protected readonly reactHint = computed(() => reactionSummary(this.reactOpts()) || 'Opportunity attack');

  protected readonly incap = computed(() => {
    const s = this.game.state();
    if (!this.game.incapacitated() || this.game.down()) return null;
    const why = s.conditions.filter(x => INCAPACITATING.includes(x.id)).map(x => CONDITIONS.find(k => k.id === x.id)?.name ?? x.id);
    return `${why.join(', ') || 'Incapacitated'}: no actions or reactions this turn. You can still move if your speed allows.`;
  });

  protected readonly emptyText = computed(() => {
    if (this.category() === 'basic') return '';
    if (this.category() !== 'suggested') return 'No options in this group. Choose All to see your other actions.';
    const t = this.t();
    if (!t?.action && !t?.bonus) return t?.move ? `Action and bonus action are spent. ${t.move} ft of movement left, then end your turn.` : 'Everything is spent. End your turn.';
    return 'Check Basic actions below, or choose All to see what’s unavailable.';
  });

  protected readonly unspent = computed(() => {
    const t = this.t();
    if (!t) return 'nothing';
    const parts = [t.action && 'action', t.bonus && 'bonus action', t.move > 0 && `${t.move} ft`, t.reaction && 'reaction', t.object && 'object interaction'].filter(Boolean);
    return parts.join(', ') || 'nothing';
  });
}
