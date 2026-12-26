import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { cannonToolsReady, focusReady, holds, incapacitated, rollAdvice } from '../../../engine/derive';
import { combineModes } from '../../../engine/dice';
import { probe } from './probe';
import { Game } from '../../game/game';
import { Icon } from '../../ui/ui';
import { CombatBar, ReadiedPanel } from './combat-bits';
import { DeathPanel } from './death';
import { EffectsList } from './effects';
import { situation } from './format';
import { OptCards } from './option-cards';
import { buildOptions, sortAll } from './options';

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
      <div class="act">
        <button class="btn lg" type="button" title="Resolve an incoming attack" (click)="game.open({ kind: 'attack' })"><fg-icon name="shield" s />I’m hit@if (game.settings().keys) {<kbd>H</kbd>}</button>
        <button class="btn lg pri" type="button" (click)="game.act({ type: 'startTurn' })"><fg-icon name="play" s />Start my turn@if (game.settings().keys) {<kbd>N</kbd>}</button>
      </div>
    </div>

    @if (line()) { <p class="situation">{{ line() }}</p> }
    @if (c()?.initiative === null || changingInit()) {
      <section class="panel ini-panel" aria-label="Initiative">
        <h3><fg-icon name="dice" s />Initiative<span class="muted">Dexterity check{{ initMode() === 'normal' ? '' : ' · ' + initMode() }}</span>
          @if (c()?.initiative !== null) { <span class="r"><span class="tag acc">Your total: {{ c()?.initiative }}</span></span> }
        </h3>
        <div class="row-btns">
          <button class="btn" [class.pri]="c()?.initiative === null" type="button" (click)="rollInit()"><fg-icon name="dice" s />Roll <span class="x">{{ initSpec().slice(1) }}</span></button>
          <form class="inline-form" (submit)="$event.preventDefault(); setInit(total)">
            <label class="sr" for="fg-ini">Initiative total</label>
            <input #total id="fg-ini" class="inp num ini-in" type="number" placeholder="Total" title="Rolled at the table? Type the total">
            <button class="btn" type="submit">Set total</button>
          </form>
          @if (changingInit()) {
            <button class="btn ghost" type="button" (click)="changingInit.set(false)">Cancel</button>
          } @else {
            <span class="hint">Enter your total if you rolled at the table.</span>
          }
        </div>
      </section>
    } @else if (first()) {
      <div class="ini-result" role="status">
        <fg-icon name="dice" /><b>Initiative {{ c()?.initiative }}</b>
        <span>Start your turn when the DM calls you.</span>
        <button class="link" type="button" (click)="changingInit.set(true)">Change</button>
      </div>
    }

    <div class="sl">Your reaction<span class="sl-r">{{ reactStatus() }}
      @if (available().length > 2 && first()) {
        <button type="button" [attr.aria-expanded]="all()" (click)="all.set(!all())">{{ all() ? 'Show fewer' : 'Show all ' + available().length }}</button>
      }
    </span></div>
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
            @for (row of plan(); track row[0]) { <dt>{{ row[0] }}</dt><dd>{{ row[1] }}</dd> }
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
  protected readonly all = signal(false);
  protected readonly changingInit = signal(false);
  private readonly initAdvice = computed(() => rollAdvice(this.game.state(), 'initiative', 'dex'));
  protected readonly initSpec = computed(() => this.game.d20Spec(this.n().initiative, this.initAdvice()));
  protected readonly initMode = computed(() => combineModes(
    !!this.initAdvice().advantage.length || this.game.rollMode() === 'advantage',
    !!this.initAdvice().disadvantage.length || this.game.rollMode() === 'disadvantage',
  ));

  /** Use next turn's gear and conditions, after any timed effects expire. */
  protected readonly plan = computed(() => {
    const def = this.def();
    const s = probe(def, this.game.state(), { type: 'startTurn' }).state;
    if (s.combat?.surprised) return [['Surprised', 'Start and end your turn when called. You can react after it ends.']];
    if (incapacitated(s)) return [['Blocked', 'Check your conditions. You cannot take actions or reactions while incapacitated.']];
    const hints = def.turnHints;
    const rows: string[][] = [];
    if (!def.cannon) rows.push(['Bonus', hints.bonus]);
    else if (s.cannon) {
      const form = def.cannon.forms.find(f => f.id === s.cannon?.form);
      rows.push(['Bonus', 'Activate ' + (form?.name ?? def.cannon.name) + ' within ' + def.cannon.rangeFt + ' ft.']);
    }
    if (!focusReady(def, s)) rows.push(['Focus', 'Equip a spellcasting focus before casting.']);
    else if (s.conc) rows.push(['Focus', 'A new concentration spell will end ' + s.conc.spell + '.']);
    else if (def.cannon && !s.cannon && cannonToolsReady(def, s)) rows.push(['Action', 'Your tools are ready. Choose a cannon in the workshop.']);
    else if (!def.arcaneFirearm || holds(s, def.arcaneFirearm.item)) rows.push(['Action', hints.action]);
    if (def.cannon && !s.cannon) {
      if (!cannonToolsReady(def, s)) rows.push(['Cannon', 'Equip smith’s or woodcarver’s tools to build one.']);
    } else rows.push(['Move', hints.move]);
    return rows;
  });

  protected readonly first = computed(() => (this.c()?.round ?? 0) === 0);
  /** At 0 HP: no turn plan to make. */
  protected readonly down = this.game.down;
  /** Says where you are, not what you did a moment ago. */
  protected readonly heading = computed(() => {
    if (this.game.dead()) return 'Dead';
    if (this.game.dying()) return 'Down · death saves';
    if (this.down()) return 'Down · stable';
    const ini = this.c()?.initiative ?? null;
    if (this.first()) return ini === null ? 'Roll initiative' : 'Awaiting your turn';
    return 'Between turns';
  });
  protected readonly line = computed(() => {
    const c = this.c();
    const s = situation(this.def(), this.game.state());
    return [c?.surprised ? 'No movement or actions on your first turn' : '', s].filter(Boolean).join(' · ');
  });

  /** Reactions worth having ready; before the first turn the initiative panel takes room, so two. */
  protected readonly available = computed(() => sortAll(buildOptions({
    game: this.game, def: this.def(), s: this.game.state(), mode: 'react', resolving: this.game.resolving(), resolve: r => this.game.resolving.set(r),
  }).filter(o => !o.off)));
  protected readonly reactions = computed(() => this.first() && !this.all() ? this.available().slice(0, 2) : this.available());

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
    return st === 'ready' ? 'No reactions available. Equip a melee weapon for opportunity attacks.' : `Reaction ${st}.`;
  });

  protected rollInit(): void {
    const mode = this.initMode();
    this.game.roll({
      label: 'Initiative', spec: this.initSpec(), mode,
      then: r => {
        this.game.rollMode.set('normal');
        if (this.game.act({ type: 'setInitiative', value: r.total }, { quiet: true })) this.changingInit.set(false);
      },
    });
  }

  protected setInit(el: HTMLInputElement): void {
    if (!el.value.trim()) { el.focus(); return; }
    if (this.game.act({ type: 'setInitiative', value: Number(el.value) })) {
      this.changingInit.set(false);
      el.value = '';
      el.blur();
    }
  }
}
