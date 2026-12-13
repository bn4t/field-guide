import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { rollAdvice } from '../../../engine/derive';
import { Game } from '../../game/game';
import { Icon, sg } from '../../ui/ui';
import { CombatBar, ReadiedPanel } from './combat-bits';
import { DeathPanel } from './death';
import { EffectsList } from './effects';
import { d20Spec, situation } from './format';
import { OptCards } from './option-cards';
import { buildOptions, pickTop } from './options';

/** In combat, between your turns (and before the first one): reactions, initiative, what's running. */
@Component({
  selector: '[fg-play-wait]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, CombatBar, ReadiedPanel, DeathPanel, EffectsList, OptCards],
  host: { style: 'display: contents' },
  template: `
    <div fg-play-death></div>
    <div fg-combat-bar></div>
    <div class="hd">
      <h2>{{ heading() }}</h2>
      <p [title]="line()">{{ line() }}</p>
      <div class="act">
        <button class="btn lg" type="button" title="Resolve an incoming attack" (click)="game.open({ kind: 'attack' })"><fg-icon name="shield" s />I’m hit@if (game.settings().keys) {<kbd>H</kbd>}</button>
        <button class="btn lg pri" type="button" (click)="game.act({ type: 'startTurn' })"><fg-icon name="play" s />Start my turn@if (game.settings().keys) {<kbd>N</kbd>}</button>
      </div>
    </div>

    @if (first() || c()?.initiative === null) {
      <section class="panel ini-panel" aria-label="Initiative">
        <h3><fg-icon name="dice" s />Initiative<span class="muted">d20{{ sg(n().initiative) }} · Dexterity check</span>
          @if (c()?.initiative !== null) { <span class="r"><span class="tag acc">Your total: {{ c()?.initiative }}</span></span> }
        </h3>
        <div class="row-btns">
          <button class="btn" [class.pri]="c()?.initiative === null" type="button" (click)="rollInit()"><fg-icon name="dice" s />Roll <span class="x">d20{{ sg(n().initiative) }}</span></button>
          <form class="inline-form" (submit)="$event.preventDefault(); setInit(total)">
            <label class="sr" for="fg-ini">Initiative total</label>
            <input #total id="fg-ini" class="inp num ini-in" type="number" placeholder="Total" title="Rolled at the table? Type the total">
            <button class="btn" type="submit">Set total</button>
          </form>
          <span class="hint">Tell the DM your total, then press Start my turn when they call your name.</span>
        </div>
      </section>
    }

    <div class="sl">Your reaction<span>{{ reactStatus() }}</span></div>
    <fg-opt-cards [opts]="reactions()" [empty]="reactEmpty()" />
    <div fg-readied></div>

    <div class="wait-low">
      <div class="wait-fx">
        <div class="sl">Running<span>ends on the game clock</span></div>
        <div fg-play-fx [limit]="4" empty="Nothing running right now."></div>
      </div>
      @if (!down()) {
      <section class="panel plan" aria-label="Plan for your next turn">
        <h3><fg-icon name="target" s />Next turn</h3>
        <dl class="kv">
          <dt>Bonus</dt><dd>{{ def().turnHints.bonus }}</dd>
          <dt>Action</dt><dd>{{ def().turnHints.action }}</dd>
          <dt>Move</dt><dd>{{ def().turnHints.move }}</dd>
        </dl>
      </section>
      }
    </div>
  `,
})
export class WaitBoard {
  protected readonly game = inject(Game);
  protected readonly c = this.game.combat;
  protected readonly def = this.game.def;
  protected readonly n = this.game.n;
  protected readonly sg = sg;

  protected readonly first = computed(() => (this.c()?.round ?? 0) === 0);
  /** At 0 HP: no turn plan to make. */
  protected readonly down = this.game.down;
  /** Says where you are, not what you did a moment ago. */
  protected readonly heading = computed(() => {
    if (this.game.dead()) return 'Dead';
    if (this.game.dying()) return 'Down · death saves';
    if (this.down()) return 'Down · stable';
    const ini = this.c()?.initiative ?? null;
    if (this.first()) return ini === null ? 'Roll initiative' : `Waiting · initiative ${ini}`;
    return ini === null ? 'Not your turn' : `Not your turn · initiative ${ini}`;
  });
  protected readonly line = computed(() => {
    const c = this.c();
    const s = situation(this.def(), this.game.state());
    if (c && c.round === 0) return [c.surprised ? 'Surprised: no moves or actions on your first turn' : 'Combat started', s].filter(Boolean).join(' · ');
    return s || `Round ${c?.round ?? 0} · waiting for your turn`;
  });

  /** Reactions worth having ready; before the first turn the initiative panel takes room, so two. */
  protected readonly reactions = computed(() => pickTop(buildOptions({
    game: this.game, def: this.def(), s: this.game.state(), mode: 'react', resolving: null, resolve: () => undefined,
  }), this.first() ? 2 : 4, false));

  protected readonly reactStatus = computed(() => {
    const c = this.c();
    if (!c) return '';
    if (this.game.incapacitated()) return 'none while incapacitated';
    if (c.surprised) return 'none until your first turn ends (surprised)';
    if (c.reaction) return `used${c.lastReaction ? ` (${c.lastReaction})` : ' this round'} · back when your turn starts`;
    return 'ready';
  });
  protected readonly reactEmpty = computed(() => {
    const st = this.reactStatus();
    return st === 'ready' ? 'No reaction to pitch right now. A melee weapon in hand allows an opportunity attack.' : `Reaction ${st}.`;
  });

  protected rollInit(): void {
    const advice = rollAdvice(this.game.state(), 'check').mode;
    const mode = advice !== 'normal' && this.game.rollMode() === 'normal' ? advice : undefined;
    this.game.roll({ label: 'Initiative', spec: d20Spec(this.n().initiative), ...(mode ? { mode } : {}), then: r => this.game.act({ type: 'setInitiative', value: r.total }, { quiet: true }) });
  }

  protected setInit(el: HTMLInputElement): void {
    if (!el.value.trim()) { el.focus(); return; }
    if (this.game.act({ type: 'setInitiative', value: Number(el.value) })) el.value = '';
  }
}
