import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Game } from '../game/game';
import { Icon, MOD_KEY } from '../ui/ui';

@Component({
  selector: 'fg-toasts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'toasts', 'aria-live': 'polite' },
  template: `
    @for (t of game.toasts(); track t.id) {
      <div class="utoast pop" [class.bad]="t.tone === 'bad'" [class.good]="t.tone === 'good'" [attr.role]="t.tone === 'bad' ? 'alert' : null"
        (pointerenter)="game.holdToasts(t.id)" (pointerleave)="game.holdToasts(null)" (focusin)="game.holdToasts(t.id)" (focusout)="game.holdToasts(null)">
        <span class="msg">{{ t.text }}</span>
        @if (t.undo && game.canUndo()) { <button type="button" (click)="game.undo(); game.dismissToast(t.id)">Undo <kbd>{{ mod }}</kbd></button> }
        @else { <button type="button" aria-label="Dismiss" (click)="game.dismissToast(t.id)"><fg-icon name="x" s /></button> }
      </div>
    }
  `,
})
export class Toasts {
  protected readonly game = inject(Game);
  protected readonly mod = MOD_KEY + 'Z';
}
