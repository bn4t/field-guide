import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { rollAdvice } from '../../../engine/derive';
import { Game } from '../../game/game';
import { Icon } from '../../ui/ui';
import { left } from './format';

/** Dying, dead or stable at 0 HP: the first thing on the board. */
@Component({
  selector: '[fg-play-death]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    @if (game.dying()) {
      <section id="fg-deathboard" class="deathboard" aria-label="Death saves" tabindex="-1">
        <div class="db-h">
          <span class="ico"><fg-icon name="skull" /></span>
          <div>
            <h2>{{ due() ? 'Death save now' : 'You’re dying' }}</h2>
            <p>At 0 HP and unconscious. Roll a plain d20 at the start of each of your turns: 10 or more is a success{{ saveBonus() }}.</p>
          </div>
          <div class="db-tally" role="status" aria-atomic="true">
            <span><small>Successes</small><span class="pips big" role="img" [attr.aria-label]="'Successes ' + s().death.s + ' of 3'">@for (i of three; track i) {<i [class.on]="i < s().death.s"></i>}</span></span>
            <span><small>Failures</small><span class="pips big bad" role="img" [attr.aria-label]="'Failures ' + s().death.f + ' of 3'">@for (i of three; track i) {<i [class.on]="i < s().death.f"></i>}</span></span>
          </div>
        </div>
        <div class="row-btns">
          <button class="btn lg pri" type="button" (click)="game.rollDeathSave()"><fg-icon name="dice" s />Roll death save @if (adv()) {<span class="x">{{ adv() }}</span>}</button>
          <form class="inline-form" (submit)="$event.preventDefault(); physical(nat)">
            <label class="sr" for="fg-ds-nat">Natural d20 rolled</label>
            <input #nat id="fg-ds-nat" class="inp num ds-in" type="number" min="1" max="20" placeholder="d20">
            <button class="btn" type="submit">I rolled this</button>
          </form>
          <span class="sp"></span>
          <button class="btn" type="button" (click)="game.act({ type: 'stabilized', source: 'an ally' })">An ally stabilised me</button>
          <button class="btn" type="button" (click)="focusHeal()"><fg-icon name="heart" s />I was healed</button>
        </div>
        <p class="hint">Damage while down: one failure, two from a critical hit. A natural 20 brings you back with 1 HP; a natural 1 counts as two failures.</p>
      </section>
    } @else if (game.dead()) {
      <section class="deathboard dead" aria-label="Dead">
        <div class="db-h">
          <span class="ico"><fg-icon name="skull" /></span>
          <div><h2>{{ def().short }} is dead</h2><p>Only magic such as Revivify brings a character back. If this was a mistake, undo it.</p></div>
        </div>
        <div class="row-btns">
          @if (game.canUndo()) { <button class="btn lg" type="button" (click)="game.undo()"><fg-icon name="undo" s />Undo {{ game.undoLabel() ?? '' }}</button> }
          <button class="btn lg" type="button" (click)="game.act({ type: 'revive', hp: 1, source: 'returned to life' })"><fg-icon name="heart" s />Returned to life with 1 HP</button>
        </div>
      </section>
    } @else if (s().hp <= 0) {
      <section class="deathboard stable" aria-label="Stable">
        <div class="db-h">
          <span class="ico"><fg-icon name="heart" /></span>
          <div><h2>Stable, unconscious</h2><p>No more death saves. @if (s().death.wakesAt !== null) {Wakes with 1 HP in {{ wakes() }} unless healed sooner.} Taking damage starts the saves again.</p></div>
        </div>
        <div class="row-btns"><button class="btn" type="button" (click)="focusHeal()"><fg-icon name="heart" s />I was healed</button></div>
      </section>
    }
  `,
})
export class DeathPanel {
  protected readonly game = inject(Game);
  protected readonly s = this.game.state;
  protected readonly def = this.game.def;
  protected readonly three = [0, 1, 2];

  protected readonly due = computed(() => !!this.s().combat?.deathSaveDue);
  protected readonly adv = computed(() => rollAdvice(this.s(), 'death').mode === 'disadvantage' ? 'disadvantage' : '');
  protected readonly saveBonus = computed(() => {
    const b = this.def().saveBonus;
    return b ? ` (your +${b} to saves counts)` : '';
  });
  protected readonly wakes = computed(() => left(this.s().death.wakesAt ?? this.game.now(), this.game.now()));

  protected physical(el: HTMLInputElement): void {
    const v = Math.floor(Number(el.value));
    if (!(v >= 1 && v <= 20)) { this.game.toast('Enter the natural d20, 1 to 20.', 'bad'); return; }
    if (this.game.act({ type: 'deathSave', natural: v })) el.value = '';
  }

  /** Healing goes through the inspector's HP box: put the cursor there. */
  protected focusHeal(): void {
    const el = document.getElementById('fg-hp-amt') as HTMLInputElement | null;
    el?.focus();
    el?.select();
    this.game.toast('Type the healing in the HP box, then press Heal (or ⇧⏎).', 'info', false, 4200);
  }
}
