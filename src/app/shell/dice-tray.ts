import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RollLog } from './roll-log';
import { PhysicalEntry } from './physical-entry';
import { Game } from '../game/game';
import { Icon } from '../ui/ui';

@Component({
  selector: '[fg-dice-tray]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, PhysicalEntry, RollLog],
  host: { class: 'dice', role: 'region', 'aria-label': 'Dice tray', '[class.pending]': '!!game.pendingPhysical()' },
  template: `
    <span class="sr" aria-live="polite" aria-atomic="true">{{ game.rollSpeech() }}</span>
    @if (game.pendingPhysical()) {
      <fg-physical-entry />
    } @else {
      @if (game.lastRoll(); as r) {
        <button class="last" type="button" popovertarget="fg-roll-log" [title]="game.rollSpeech() + ' · View recent rolls'"
          [attr.aria-label]="'Recent rolls · ' + game.rollSpeech()">
          @for (roll of [r]; track roll.id) {
            <span class="d20b pop" [class.crit]="r.nat === 20" [class.fumble]="r.nat === 1"><span class="num">{{ r.total }}</span></span>
          }
          <span class="meta">
            <b>{{ r.label }}{{ r.mode === 'advantage' ? ' · adv' : r.mode === 'disadvantage' ? ' · dis' : '' }}{{ r.physical ? ' · real dice' : '' }}</b>
            <span>{{ r.detail }}</span>
          </span>
          @if (r.nat === 20) {<em class="nat crit">NAT 20</em>} @else if (r.nat === 1) {<em class="nat fumble">NAT 1</em>}
          <fg-icon name="chevron-down" s />
        </button>
        <fg-roll-log />
      } @else {
        <div class="last"><span class="tray-mark"><fg-icon name="d20" /></span><div class="meta"><b>Dice tray</b><span>Choose a die to roll</span></div></div>
      }
      <div class="dset" role="group" aria-label="Roll a die">
        @for (n of dice; track n) {
          <button type="button" [class.d20]="n === 20" [title]="'Roll d' + n" (click)="game.roll({ label: 'd' + n, spec: '1d' + n })">d{{ n }}</button>
        }
      </div>
      <div class="seg" role="group" aria-label="Roll mode" [attr.data-mode]="game.rollMode()">
        <button type="button" [attr.aria-pressed]="game.rollMode() === 'normal'" (click)="game.rollMode.set('normal')">Normal</button>
        <button type="button" [attr.aria-pressed]="game.rollMode() === 'advantage'" title="Next d20 roll with advantage" (click)="game.rollMode.set('advantage')">Adv</button>
        <button type="button" [attr.aria-pressed]="game.rollMode() === 'disadvantage'" title="Next d20 roll with disadvantage" (click)="game.rollMode.set('disadvantage')">Dis</button>
      </div>
      <button class="tgl" type="button" aria-label="Physical dice" [attr.aria-pressed]="game.settings().physical" [title]="game.settings().physical ? 'Physical dice on: you type what you rolled' : 'Physical dice: type what you rolled instead'" (click)="togglePhysical()"><fg-icon name="hand" /></button>
    }
  `,
})
export class DiceTray {
  protected readonly game = inject(Game);
  protected readonly dice = [4, 6, 8, 10, 12, 20];

  protected togglePhysical(): void {
    const on = !this.game.settings().physical;
    this.game.setSettings({ physical: on });
    this.game.toast(on ? 'Physical dice: rolls now ask for the faces you rolled.' : 'Digital dice.', 'info', false, 2600);
  }
}
