import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal } from '@angular/core';
import { bonus } from '../../../engine/core';
import { rollAdvice } from '../../../engine/derive';
import { Game } from '../../game/game';
import { Icon } from '../../ui/ui';
import { cap, val } from './util';

interface Ray { target: string; atk: number | null; d20: number | null; res: 'h' | 'm' | null; dmg: number | null; crit: boolean; wand: boolean }

const fresh = (): Ray => ({ target: '', atk: null, d20: null, res: null, dmg: null, crit: false, wand: false });

/**
 * Multi-attack spell resolver (Scorching Ray): one row per ray with a to-hit roll, the DM's hit or miss,
 * and a damage roll. State is local: the cast itself is already in the engine.
 */
@Component({
  selector: 'fg-ray-resolver',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    <div class="resolver" role="group" [attr.aria-label]="'Resolve ' + spell()">
      <div class="rv-h">
        <span>Resolve the rays@if (advice(); as a) { <em class="rv-adv">{{ a }}</em> }</span>
        <span>{{ typeLabel() }} dealt so far <b class="num">{{ total() }}</b>
          <button class="rv-reset" type="button" (click)="reset()">Start over</button></span>
      </div>
      @for (r of rows(); track $index; let i = $index) {
        <div class="ray">
          <span class="rl2">
            <b>Ray {{ i + 1 }}@if (wandAt() === i) {<em class="wand">+{{ wandDie() }} wand</em>}@if (r.crit) {<em class="wand">critical</em>}</b>
            <span><i></i><input class="ray-tg" type="text" placeholder="Target" [attr.aria-label]="'Ray ' + (i + 1) + ' target'" [value]="r.target" (input)="patch(i, { target: val($event) })"></span>
          </span>
          @if (r.atk === null) {
            <button class="rbtn" type="button" (click)="toHit(i)"><fg-icon name="dice" s />{{ attackRoll().spec.slice(1) }}</button>
          } @else {
            <span class="rres"><b>{{ r.atk }}</b><span class="muted">{{ r.d20 === 20 ? 'nat 20' : r.d20 === 1 ? 'nat 1' : 'to hit' }}</span></span>
          }
          @if (r.atk === null) {
            <span class="rdim">roll first</span>
          } @else {
            <span class="hm" role="group" [attr.aria-label]="'Ray ' + (i + 1) + ' result'">
              <button class="h" type="button" [attr.aria-pressed]="r.res === 'h'" (click)="mark(i, 'h')">Hit</button>
              <button class="m" type="button" [attr.aria-pressed]="r.res === 'm'" (click)="mark(i, 'm')">Miss</button>
            </span>
          }
          @if (r.res === 'm') {
            <span class="rdim">—</span>
          } @else if (r.res !== 'h') {
            <span class="rdim"></span>
          } @else if (r.dmg === null) {
            <button class="rbtn" type="button" (click)="damageRoll(i)"><fg-icon name="dice" s />{{ specFor(i) }}</button>
          } @else {
            <span class="rdmg"><b>{{ r.dmg }}</b> {{ damageType() }}</span>
          }
        </div>
      }
    </div>
  `,
})
export class RayResolver {
  protected readonly game = inject(Game);
  readonly spell = input.required<string>();
  readonly count = input.required<number>();
  readonly attack = input.required<number>();
  readonly damage = input.required<string>();
  /** Damage spec with the Arcane Firearm die, or null when the wand isn't in hand. */
  readonly wandDamage = input<string | null>(null);
  readonly wandDie = input('');
  readonly damageType = input('');

  protected readonly attackRoll = computed(() => this.game.attackRoll('1d20' + bonus(this.attack())));
  protected readonly val = val;
  protected readonly rows = linkedSignal<Ray[]>(() => Array.from({ length: this.count() }, fresh));
  protected readonly total = computed(() => this.rows().reduce((n, r) => n + (r.res === 'h' && r.dmg !== null ? r.dmg : 0), 0));
  protected readonly typeLabel = computed(() => cap(this.damageType()) || 'Damage');

  /** The wand die goes on one damage roll: the first ray that hasn't missed, until it's spent. */
  protected readonly wandAt = computed(() => {
    if (!this.wandDamage()) return -1;
    const rows = this.rows();
    const used = rows.findIndex(r => r.wand);
    return used >= 0 ? used : rows.findIndex(r => r.res !== 'm' && r.dmg === null);
  });

  protected readonly advice = computed(() => {
    if (this.game.rollMode() !== 'normal') return 'Next ray · ' + this.game.rollMode() + ' from the dice tray';
    const a = rollAdvice(this.game.state(), 'ranged-attack');
    if (a.mode === 'normal') return '';
    return `${a.mode === 'advantage' ? 'Advantage' : 'Disadvantage'}: ${(a.mode === 'advantage' ? a.advantage : a.disadvantage).join(', ')}.`;
  });

  protected patch(i: number, p: Partial<Ray>): void {
    this.rows.update(rows => rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  }

  protected specFor(i: number): string {
    return i === this.wandAt() && this.wandDamage() ? this.wandDamage()! : this.damage();
  }

  protected toHit(i: number): void {
    this.game.roll({
      label: `${this.spell()} · ray ${i + 1} to hit`,
      ...this.attackRoll(),
      then: r => this.patch(i, { atk: r.total, d20: r.d20, res: r.d20 === 20 ? 'h' : r.d20 === 1 ? 'm' : null, crit: r.d20 === 20, dmg: null }),
    });
  }

  protected mark(i: number, res: 'h' | 'm'): void {
    const r = this.rows()[i];
    const next = r.res === res ? null : res;
    this.patch(i, { res: next, ...(next !== 'h' ? { dmg: null, wand: false } : {}) });
  }

  protected damageRoll(i: number): void {
    const spec = this.specFor(i);
    const wand = !!this.wandDamage() && spec === this.wandDamage();
    this.game.roll({
      label: `${this.spell()} · ray ${i + 1} damage${wand ? ' + wand' : ''}`,
      spec, mode: 'normal', crit: this.rows()[i].crit,
      then: r => this.patch(i, { dmg: r.total, wand }),
    });
  }

  protected reset(): void { this.rows.set(Array.from({ length: this.count() }, fresh)); }
}
