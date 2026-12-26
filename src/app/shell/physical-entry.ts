import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { readPhysical } from '../game/physical';
import { Game } from '../game/game';
import { Icon } from '../ui/ui';

/** Same face order as scorePhysical, including extra dice from effects and critical hits. */
@Component({
  selector: 'fg-physical-entry',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    @if (game.pendingPhysical(); as p) {
      <form class="face-entry" (submit)="$event.preventDefault(); submit()">
        <input #phys id="fg-phys" class="inp" type="text" autocomplete="off" spellcheck="false" placeholder="Faces"
          [attr.aria-invalid]="!!entry()?.error || invalid()" [attr.aria-label]="'Faces rolled for ' + p.label"
          aria-describedby="fg-faces" (input)="text.set(phys.value); invalid.set(false)">
        <div id="fg-faces" class="instructions">
          <b [title]="p.label + ' · ' + p.spec">{{ p.label }}{{ p.mode === 'advantage' ? ' · adv' : p.mode === 'disadvantage' ? ' · dis' : '' }}</b>
          <span role="status" [class.invalid]="entry()?.error || invalid()" [class.scored]="entry()?.result" [title]="entry()?.result?.detail ?? p.spec">
            @if (entry()?.result; as r) {
              Total {{ r.total }}{{ r.nat20 ? ' · NAT 20' : r.nat1 ? ' · NAT 1' : '' }}{{ r.crit ? ' · critical damage' : '' }}
            } @else {
              {{ entry()?.error ?? entry()?.hint }}
            }
          </span>
        </div>
        <button class="btn pri" type="submit" title="Submit roll" aria-label="Submit roll"><span>Enter</span><fg-icon name="enter" s /></button>
        <button class="btn" type="button" [title]="p.undoAction ? 'Keep the action and skip the dice (Esc)' : 'Cancel roll (Esc)'"
          [attr.aria-label]="p.undoAction ? 'Skip roll' : 'Cancel roll'" (click)="game.skipPhysical()"><span>{{ p.undoAction ? 'Skip roll' : 'Cancel' }}</span><fg-icon name="x" s /></button>
        @if (game.physicalUndo(); as action) {
          <button class="btn" type="button" [title]="'Undo ' + action" (click)="game.undoPhysical()"><fg-icon name="undo" s /><span>Undo {{ action }}</span></button>
        }
      </form>
    }
  `,
})
export class PhysicalEntry {
  protected readonly game = inject(Game);
  private readonly phys = viewChild<ElementRef<HTMLInputElement>>('phys');
  protected readonly invalid = signal(false);
  protected readonly text = signal('');
  protected readonly entry = computed(() => {
    const req = this.game.pendingPhysical();
    return req ? readPhysical(req, this.text()) : null;
  });

  constructor() {
    effect(() => {
      const el = this.phys()?.nativeElement;
      if (el && this.game.pendingPhysical()) {
        this.invalid.set(false);
        this.text.set('');
        el.value = '';
        queueMicrotask(() => el.focus());
      }
    });
  }

  protected submit(): void {
    const el = this.phys()?.nativeElement;
    if (!el) return;
    if (this.game.submitPhysical(el.value)) {
      // Even before the next render, a new shortcut should go to the board.
      el.blur();
    } else {
      this.invalid.set(true);
      el.select();
    }
  }
}
