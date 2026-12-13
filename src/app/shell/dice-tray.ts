import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, viewChild } from '@angular/core';
import { isD20Spec } from '../../engine/dice';
import { Game } from '../game/game';
import { Icon } from '../ui/ui';

@Component({
  selector: '[fg-dice-tray]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'dice', role: 'region', 'aria-label': 'Dice tray', '[class.pending]': '!!game.pendingPhysical()' },
  template: `
    @if (game.pendingPhysical(); as p) {
      <form class="last phys-in" (submit)="$event.preventDefault(); submit()">
        <input #phys id="fg-phys" type="text" autocomplete="off" [placeholder]="placeholder()" [attr.aria-label]="'Faces rolled for ' + p.label">
        <div class="meta"><b>{{ prompt() }}</b><span [title]="p.label">{{ p.spec }} · {{ p.label }}</span></div>
        <button class="btn pri" type="submit">Enter <kbd>⏎</kbd></button>
        <button class="btn" type="button" (click)="game.cancelPhysical()">Cancel <kbd>Esc</kbd></button>
      </form>
    } @else if (game.lastRoll(); as r) {
      <div class="last" [title]="game.rollSpeech()">
        <span class="d20b" [class.crit]="r.nat === 20" [class.fumble]="r.nat === 1"><span class="num pop">{{ r.total }}</span></span>
        <div class="meta"><b>{{ r.label }}{{ r.mode === 'advantage' ? ' · adv' : r.mode === 'disadvantage' ? ' · dis' : '' }}{{ r.physical ? ' · real dice' : '' }}@if (r.nat === 20) {<em class="nat crit">NAT 20</em>} @else if (r.nat === 1) {<em class="nat fumble">NAT 1</em>}</b><span>{{ r.detail }}</span></div>
      </div>
    } @else {
      <div class="last"><span class="d20b"><span class="num">–</span></span><div class="meta"><b>No rolls yet</b><span>Pick a die to roll</span></div></div>
    }
    <!-- Always present, so the first roll is announced too. -->
    <span class="sr" aria-live="polite" aria-atomic="true">{{ game.rollSpeech() }}</span>
    <div class="hist" title="Previous rolls">
      @for (r of history(); track r.id) { <span [title]="r.label + ': ' + r.detail">{{ r.total }}</span> }
    </div>
    <div class="dset">
      @for (n of dice; track n) {
        <button type="button" [class.d20]="n === 20" [title]="'Roll d' + n" (click)="game.roll({ label: 'd' + n, spec: '1d' + n })">d{{ n }}</button>
      }
    </div>
    <div class="seg" role="group" aria-label="Roll mode">
      <button type="button" [attr.aria-pressed]="game.rollMode() === 'normal'" (click)="game.rollMode.set('normal')">Normal</button>
      <button type="button" [attr.aria-pressed]="game.rollMode() === 'advantage'" title="Next d20 roll with advantage" (click)="game.rollMode.set('advantage')">Adv</button>
      <button type="button" [attr.aria-pressed]="game.rollMode() === 'disadvantage'" title="Next d20 roll with disadvantage" (click)="game.rollMode.set('disadvantage')">Dis</button>
    </div>
    <button class="tgl" type="button" aria-label="Physical dice" [attr.aria-pressed]="game.settings().physical" [title]="game.settings().physical ? 'Physical dice on: you type what you rolled' : 'Physical dice: type what you rolled instead'" (click)="togglePhysical()"><fg-icon name="hand" /></button>
  `,
})
export class DiceTray {
  protected readonly game = inject(Game);
  protected readonly dice = [4, 6, 8, 10, 12, 20];
  private readonly phys = viewChild<ElementRef<HTMLInputElement>>('phys');

  protected readonly history = computed(() => this.game.tray().slice(1, 4));

  protected readonly prompt = computed(() => {
    const p = this.game.pendingPhysical();
    if (!p) return '';
    if (isD20Spec(p.spec)) return p.mode && p.mode !== 'normal' ? 'Type both d20s you rolled' : 'Type the d20 you rolled';
    return 'Type the faces you rolled, or =total';
  });
  protected readonly placeholder = computed(() => {
    const p = this.game.pendingPhysical();
    if (!p) return '';
    return isD20Spec(p.spec) ? (p.mode && p.mode !== 'normal' ? '12 17' : 'd20') : 'faces';
  });

  constructor() {
    // Focus the entry box as soon as a physical roll is requested.
    effect(() => {
      const el = this.phys()?.nativeElement;
      if (el && this.game.pendingPhysical()) { el.value = ''; queueMicrotask(() => el.focus()); }
    });
  }

  protected submit(): void {
    const el = this.phys()?.nativeElement;
    if (el && this.game.submitPhysical(el.value)) el.value = '';
  }

  protected togglePhysical(): void {
    const on = !this.game.settings().physical;
    this.game.setSettings({ physical: on });
    this.game.toast(on ? 'Physical dice: rolls now ask for the faces you rolled.' : 'Digital dice.', 'info', false, 2600);
  }
}
