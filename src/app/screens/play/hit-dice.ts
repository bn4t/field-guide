import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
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
            <button class="btn pri" type="button" [fgFocus]="inDialog() && !canHeal()" (click)="finish()">Finish rest</button>
          </span>
        </h3>
        <div class="hd-row">
          <span class="hd-k">Hit Dice</span>
          <fg-pips [max]="def().level" [on]="s().hitDice" [sm]="def().level > 8" />
          <b class="num">{{ s().hitDice }}/{{ def().level }}</b>
          <span class="muted">d{{ def().hitDie }}{{ sg(con()) }} each</span>
          <span class="hd-health num">{{ s().hp }}/{{ game.hpMax() }} HP</span>
        </div>
        @if (s().hitDice && (canHeal() || spendAnyway())) {
          <div class="row-btns">
            @if (!game.settings().physical) {
              <button class="btn pri" type="button" [fgFocus]="inDialog() && canHeal()" (click)="spend()">
                <fg-icon name="dice" s />Spend a Hit Die <span class="x">d{{ def().hitDie }}{{ sg(con()) }}</span>
              </button>
            }
            <form class="inline-form" (submit)="$event.preventDefault(); spend(face)">
              <input #face [id]="inDialog() ? 'fg-rest-face' : 'fg-hd-face'" [attr.aria-label]="'Face of the d' + def().hitDie + ' you rolled'"
                class="inp num hd-in" type="text" inputmode="numeric" autocomplete="off" [placeholder]="'d' + def().hitDie"
                [fgFocus]="inDialog() && game.settings().physical && canHeal()" [value]="value()" (input)="value.set(face.value)"
                [attr.aria-invalid]="!!value() && preview() === null">
              <button class="btn" [class.pri]="game.settings().physical" type="submit" [disabled]="preview() === null">Use real die<fg-icon name="enter" s /></button>
            </form>
          </div>
          @if (value()) {
            @if (preview(); as p) {
              <p class="hd-preview" role="status">{{ s().hp }} → {{ p.hp }} HP · Heal {{ p.gain }}@if (p.excess) { · {{ p.excess }} over maximum }</p>
            } @else {
              <p role="alert" class="hd-invalid">Enter a whole face from 1 to {{ def().hitDie }}.</p>
            }
          } @else if (game.settings().physical) {
            <p class="hint">Enter the face of your d{{ def().hitDie }}. The {{ sg(con()) }} from CON is included.</p>
          }
        } @else if (s().hitDice) {
          <p class="hint">Full HP. Save your remaining Hit Dice.
            <button class="link" type="button" (click)="spendAnyway.set(true)">Spend anyway</button>
          </p>
        } @else { <p class="hint">No Hit Dice left. A long rest restores some.</p> }
        @if (r.spent) {
          <div class="hd-summary" role="status">
            <span>Spent {{ r.spent }} Hit {{ r.spent === 1 ? 'Die' : 'Dice' }} for <b>{{ r.healed }} HP</b>.</span>
            @if (game.lastAction() === 'spendHitDie') {
              <button class="link" type="button" (click)="game.undo()"><fg-icon name="undo" s />Undo die</button>
            }
          </div>
        }
        @if (r.song) {
          <p class="hint"><b>Song of Rest</b> · {{ r.song }} extra healing {{ r.spent ? 'when you finish' : 'if you spend a Hit Die' }}.</p>
        }
      </section>
    }
  `,
})
export class HitDice {
  protected readonly game = inject(Game);
  protected readonly s = this.game.state;
  protected readonly def = this.game.def;
  protected readonly sg = sg;
  readonly inDialog = input(false);
  protected readonly rest = computed(() => this.s().rest);
  protected readonly con = computed(() => this.game.n().mods.con);
  protected readonly since = computed(() => formatTimeOfDay(this.rest()?.startedAt ?? this.game.now()));
  protected readonly value = signal('');
  protected readonly spendAnyway = signal(false);
  protected readonly canHeal = computed(() => this.s().hitDice > 0 && this.s().hp < this.game.hpMax());
  protected readonly preview = computed(() => {
    const raw = this.value().trim();
    const face = Number(raw);
    if (!/^\d+$/.test(raw) || face < 1 || face > this.def().hitDie) return null;
    const rolled = Math.max(0, face + this.con());
    const gain = Math.min(rolled, this.game.hpMax() - this.s().hp);
    return { face, gain, hp: this.s().hp + gain, excess: rolled - gain };
  });

  protected finish(): void {
    this.game.moveOn({ type: 'finishRest' }, () => { if (this.inDialog()) this.game.close(); });
  }

  protected spend(input?: HTMLInputElement): void {
    const face = this.preview()?.face;
    if (input && face === undefined) { input.focus(); return; }
    if (this.game.act({ type: 'spendHitDie', face: input ? face : undefined })) {
      this.value.set('');
      this.spendAnyway.set(false);
      if (this.canHeal()) input?.focus();
    }
  }
}
