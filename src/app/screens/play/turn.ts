import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CONDITIONS, INCAPACITATING } from '../../../engine/core';
import { holds } from '../../../engine/derive';
import { Game } from '../../game/game';
import { Icon } from '../../ui/ui';
import { OtherActions } from './actions';
import { CombatBar, ReadiedPanel } from './combat-bits';
import { DeathPanel } from './death';
import { situation } from './format';
import { MoveToken } from './movement';
import { OptCards } from './option-cards';
import { OptCtx, OptMode, bestTitle, buildOptions, pickTop, reactionSummary, sortAll } from './options';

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
      <h2>{{ game.dead() ? 'Dead' : 'Your turn' }}</h2>
      <div class="act">
        <button class="btn lg" type="button" title="Resolve an incoming attack" (click)="game.open({ kind: 'attack' })"><fg-icon name="shield" s />I’m hit@if (game.settings().keys) {<kbd>H</kbd>}</button>
        <button class="btn lg pri" type="button" [disabled]="game.deathSaveDue()" (click)="game.act({ type: 'endTurn' })">End turn@if (game.settings().keys) {<kbd>E</kbd>}</button>
      </div>
    </div>

    @if (!game.down()) {
      <p class="situation">{{ line() }}</p>
      @if (incap(); as why) { <div class="notice bad"><fg-icon name="warn" s />{{ why }}</div> }

      <div class="economy" role="group" aria-label="Turn resources">
        @for (token of tokens(); track token.id) {
          @if (token.id === 'reaction') { <div fg-move-token></div> }
          <button class="tok" type="button" [class.react]="token.id === 'reaction'" [class.used]="!token.ready"
            [attr.aria-pressed]="token.spent" [disabled]="token.blocked" [title]="token.title" (click)="game.toggleToken(token.id)">
            <span class="tok-h"><i class="dot"></i>{{ token.label }}@if (game.settings().keys) {<kbd>{{ token.key }}</kbd>}</span>
            <span class="st">@if (token.spent && !token.blocked) {<fg-icon name="check" s />}{{ token.status }}</span>
            <span class="sb" [title]="token.hint">{{ token.hint }}</span>
          </button>
        }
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
  private ctx(mode: OptMode): OptCtx {
    return { game: this.game, def: this.game.def(), s: this.game.state(), mode, resolving: this.game.resolving(), resolve: r => this.game.resolving.set(r) };
  }

  protected readonly opts = computed(() => buildOptions(this.ctx('turn')));
  private readonly reactOpts = computed(() => buildOptions({ ...this.ctx('react'), resolving: null }));
  protected readonly shown = computed(() => {
    const group = this.category();
    if (group === 'basic') return [];
    if (group === 'suggested') return pickTop(this.opts());
    return sortAll(this.opts().filter(o => group === 'all' || o.category === group));
  });

  protected readonly line = computed(() => {
    const def = this.game.def();
    const state = this.game.state();
    const current = situation(def, state);
    if (current) return current;
    if (this.c()?.surprised) return 'No movement or actions until your first turn ends.';
    if (this.t()?.action) {
      if (!this.game.focusReady()) return 'Equip a focus to cast spells, or choose a weapon attack.';
      if (!def.arcaneFirearm || holds(state, def.arcaneFirearm.item)) return def.turnHints.action;
      return 'Your tools can cast spells. Equip the wand for its extra damage die.';
    }
    return 'Still available · ' + this.unspent();
  });
  protected readonly tokens = computed(() => {
    const c = this.c();
    const blocked = !!c?.surprised || this.game.incapacitated();
    const reaction = reactionSummary(this.reactOpts());
    return ([
      { id: 'action', key: 'A', label: 'Action', hint: c?.lastAction ?? 'Cast or attack' },
      { id: 'bonus', key: 'B', label: 'Bonus action', hint: c?.lastBonus ?? bestTitle(this.opts(), 'bonus') ?? (this.game.def().cannon && !this.game.state().cannon ? 'No cannon built' : 'Other ability') },
      { id: 'reaction', key: 'R', label: 'Reaction', hint: c?.lastReaction ?? reaction.split(' · ')[0] ?? '' },
    ] as const).map(token => {
      const spent = !!c?.[token.id];
      const status = c?.surprised ? 'Surprised' : blocked ? 'Blocked' : spent ? 'Used' : token.id === 'reaction' ? 'Ready' : 'Available';
      const hint = blocked ? (c?.surprised ? 'First turn' : 'Incapacitated') : token.hint;
      const toggle = spent ? 'Restore' : 'Spend';
      const title = blocked ? hint : [toggle + ' ' + token.label.toLowerCase(), token.id === 'reaction' && !spent ? reaction : hint].join(' · ');
      return { ...token, hint, title, status, spent, blocked, ready: !blocked && !spent };
    });
  });

  protected readonly incap = computed(() => {
    const s = this.game.state();
    if (!this.game.incapacitated() || this.game.down()) return null;
    const why = s.conditions.filter(x => INCAPACITATING.includes(x.id)).map(x => CONDITIONS.find(k => k.id === x.id)?.name ?? x.id);
    return `${why.join(', ') || 'Incapacitated'}: no actions or reactions this turn. You can still move if your speed allows.`;
  });

  protected readonly emptyText = computed(() => {
    if (this.category() === 'basic') return '';
    if (this.category() !== 'suggested') return 'No options in this group. Choose All to see your other actions.';
    if (this.c()?.surprised) return 'You can react once this turn ends.';
    if (this.incap()) return 'Your actions are unavailable while incapacitated.';
    const t = this.t();
    if (!t?.action && !t?.bonus) return t?.move ? `Action and bonus action are spent. ${t.move} ft of movement left, then end your turn.` : 'Action, bonus action and movement spent. End your turn when ready.';
    if (!t?.action) return 'No suggested bonus actions. Move or use an object if needed, then end your turn.';
    return 'Check Basic actions below, or choose All to see what’s unavailable.';
  });

  protected readonly unspent = computed(() => {
    const t = this.t();
    if (!t || this.c()?.surprised) return 'nothing';
    const parts = [t.action && 'action', t.bonus && 'bonus action', t.move > 0 && `${t.move} ft`, t.reaction && 'reaction', t.object && 'object interaction'].filter(Boolean);
    return parts.join(', ') || 'nothing';
  });
}
