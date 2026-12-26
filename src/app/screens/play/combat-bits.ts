import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Game } from '../../game/game';
import { Icon } from '../../ui/ui';
import { combatClock } from './format';
import { probe } from './probe';

/**
 * The initiative strip. The app tracks one character, so it shows the round,
 * the time in combat and your own initiative rather than the whole order.
 */
@Component({
  selector: '[fg-combat-bar]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'init', 'aria-label': 'Combat' },
  template: `
    @if (game.combat(); as c) {
      <span class="rnd"><fg-icon name="swords" />{{ c.round ? 'Round ' + c.round : 'Combat' }}</span>
      @if (c.round) { <span class="elapsed num" title="Time in combat"><fg-icon name="clock" s />{{ combatClock(c.round) }}</span> }
      @if (game.edit() || c.initiative !== null) {
        <span class="initiative">Initiative
          @if (game.edit()) {
            <input class="edit-num ini-edit" type="number" [value]="c.initiative ?? ''" aria-label="Initiative" (change)="setInit($event)">
          } @else { <b class="num">{{ c.initiative }}</b> }
        </span>
      }
      @if (c.surprised) { <span class="ic foe" title="No movement or actions on your first turn, no reactions until it ends"><b>!</b>Surprised</span> }
      @if (c.disengage) { <span class="ic"><b><fg-icon name="check" s /></b>Disengaged</span> }
      @if (c.dash) { <span class="ic"><b><fg-icon name="check" s /></b>Dashed</span> }
      <span class="init-sp"></span>
      @if (confirming()) {
        <span class="end-confirm" (keydown.escape)="confirming.set(false)">
          <button class="btn init-end" type="button" (click)="confirming.set(false)">Keep fighting</button>
          <button class="btn danger init-end" type="button" (click)="game.act({ type: 'endCombat' })">Confirm end</button>
        </span>
      } @else {
        <button class="btn ghost init-end" type="button" (click)="confirming.set(true)"><fg-icon name="x" s />End combat</button>
      }
    }
  `,
})
export class CombatBar {
  protected readonly game = inject(Game);
  protected readonly combatClock = combatClock;
  protected readonly confirming = signal(false);

  protected setInit(e: Event): void {
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v)) this.game.act({ type: 'setInitiative', value: v }, { quiet: true });
  }
}

/** A readied action waiting for its trigger, with the reaction that releases it. */
@Component({
  selector: '[fg-readied]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    @if (game.state().readied; as r) {
      <div class="readied" role="status">
        <span class="rd-ic"><fg-icon name="clock" s /></span>
        <span class="rd-t"><b>Readied: {{ r.response }}</b><small>when {{ r.trigger }}@if (r.spell) { · held with concentration, the slot is spent}</small></span>
        <button class="btn pri" type="button" [title]="release().ok ? 'Uses your reaction' : release().error ?? ''" (click)="game.act({ type: 'releaseReadied' })">Release<span class="x">reaction</span></button>
      </div>
    }
  `,
})
export class ReadiedPanel {
  protected readonly game = inject(Game);
  protected readonly release = computed(() => probe(this.game.def(), this.game.state(), { type: 'releaseReadied' }));
}
