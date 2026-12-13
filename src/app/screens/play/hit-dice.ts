import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { formatTimeOfDay } from '../../../engine/core';
import { Game } from '../../game/game';
import { Icon, Pips, sg, FocusOnRender } from '../../ui/ui';

/** The open short rest: spend Hit Dice (digital or a real die), then finish. */
@Component({
  selector: 'fg-hit-dice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Pips, FocusOnRender],
  host: { style: 'display: contents' },
  template: `
    @if (rest(); as r) {
      <section class="panel rest-panel" aria-label="Short rest">
        <h3><fg-icon name="moon" s />Short rest · since {{ since() }}
          <span class="r">
            @if (!inDialog()) { <button class="btn ghost" type="button" (click)="game.open({ kind: 'rest', rest: 'short' })">Details</button> }
            <button class="btn pri" type="button" [fgFocus]="inDialog() && s().hitDice < 1" (click)="finish()">Finish rest</button>
          </span>
        </h3>
        <div class="hd-row">
          <span class="hd-k">Hit Dice</span>
          <fg-pips [max]="def().level" [on]="s().hitDice" [sm]="def().level > 8" />
          <b class="num">{{ s().hitDice }}/{{ def().level }}</b>
          <span class="muted">d{{ def().hitDie }}{{ sg(con()) }} each · HP {{ s().hp }}/{{ game.hpMax() }}</span>
        </div>
        <div class="row-btns">
          <button class="btn" [class.pri]="s().hitDice > 0 && s().hp < game.hpMax()" type="button" [fgFocus]="inDialog() && s().hitDice > 0" [disabled]="s().hitDice < 1" (click)="spend(face)">
            <fg-icon name="dice" s />Spend a Hit Die <span class="x">d{{ def().hitDie }}{{ sg(con()) }}</span>
          </button>
          <form class="inline-form" (submit)="$event.preventDefault(); physical(face)">
            <input #face [id]="inDialog() ? 'fg-rest-face' : 'fg-hd-face'" [attr.aria-label]="'Face of the d' + def().hitDie + ' you rolled'" class="inp num hd-in" type="number" min="1" [max]="def().hitDie" [placeholder]="'d' + def().hitDie" [disabled]="s().hitDice < 1">
            <button class="btn ghost" type="submit" [disabled]="s().hitDice < 1">Rolled a real die</button>
          </form>
        </div>
        <p class="hint">
          @if (r.spent) { Spent {{ r.spent }} Hit {{ r.spent === 1 ? 'Die' : 'Dice' }} for {{ r.healed }} HP. }
          @else if (s().hitDice < 1) { No Hit Dice left; half come back on a long rest. }
          @else if (s().hp >= game.hpMax()) { You’re at full HP; spending more won’t help. }
          @else { Each die heals its roll {{ sg(con()) }} (CON). }
          @if (r.song) { Song of Rest adds {{ r.song }} at the end{{ r.songUsed ? ' (used)' : r.spent ? '' : ', once at least one Hit Die is spent' }}. }
        </p>
      </section>
    }
  `,
})
export class HitDice {
  protected readonly game = inject(Game);
  protected readonly s = this.game.state;
  protected readonly def = this.game.def;
  protected readonly sg = sg;
  /** Inside the rest dialog: no "Details" link, finishing closes it. */
  readonly inDialog = input(false);

  protected readonly rest = computed(() => this.s().rest);
  protected readonly con = computed(() => this.game.n().mods.con);
  protected readonly since = computed(() => formatTimeOfDay(this.rest()?.startedAt ?? this.game.now()));

  protected spend(face: HTMLInputElement): void {
    if (this.game.settings().physical) {
      face.focus();
      this.game.toast(`Type the d${this.def().hitDie} you rolled, then Enter.`, 'info', false, 3200);
      return;
    }
    this.game.act({ type: 'spendHitDie' });
  }

  protected physical(el: HTMLInputElement): void {
    const v = Math.floor(Number(el.value));
    if (!el.value.trim()) { el.focus(); return; }
    if (this.game.act({ type: 'spendHitDie', face: v })) el.value = '';
  }

  protected finish(): void {
    if (this.game.act({ type: 'finishRest' }) && this.inDialog()) this.game.close();
  }
}
