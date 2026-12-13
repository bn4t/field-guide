import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, computed, inject, viewChild } from '@angular/core';
import { formatRemaining } from '../../engine/core';
import { cannonMax } from '../../engine/derive';
import { Game } from '../game/game';
import { Icon } from '../ui/ui';

/** Quick look at the companion; everything else happens in the workshop screen. */
@Component({
  selector: 'fg-cannon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    <div class="scrim" (click)="game.close()"></div>
    <div class="dlg mid" role="dialog" aria-modal="true" aria-labelledby="fg-cannon-h">
      <div class="dlg-h">
        <div>
          <h3 id="fg-cannon-h">{{ title() }}</h3>
          <p>{{ status() }}</p>
        </div>
        <button class="ib" type="button" aria-label="Close" (click)="game.close()"><fg-icon name="x" /></button>
      </div>
      @if (game.state().cannon; as c) {
        <dl class="kv">
          <dt>HP</dt><dd class="num">{{ c.hp }} / {{ max() }}{{ c.temp ? ' · +' + c.temp + ' temp' : '' }}</dd>
          <dt>Form</dt><dd>{{ formName() }}</dd>
          <dt>Time left</dt><dd class="num">{{ left(c.endsAt) }}</dd>
          <dt>Distance</dt><dd>{{ c.inRange ? 'Within ' + game.def().cannon!.rangeFt + ' ft' : 'Out of range' }}</dd>
        </dl>
      }
      <div class="foot">
        <span class="l">Esc closes</span>
        <button class="btn" type="button" (click)="game.close()">Close</button>
        <button #go class="btn pri" type="button" (click)="game.go('companion')">{{ game.def().cannon ? 'Open the workshop' : 'Open performances' }}</button>
      </div>
    </div>
  `,
})
export class CannonDialog implements AfterViewInit {
  protected readonly game = inject(Game);
  private readonly goBtn = viewChild<ElementRef<HTMLButtonElement>>('go');

  protected readonly max = computed(() => cannonMax(this.game.def()));
  protected readonly title = computed(() => {
    const cd = this.game.def().cannon;
    return cd ? `${cd.name}’s workshop` : 'Bard abilities';
  });
  protected readonly status = computed(() => {
    const cd = this.game.def().cannon;
    if (!cd) return `${this.game.def().short} has no companion to build. Bardic tools live under Bard abilities.`;
    return this.game.state().cannon ? `${cd.name} is on the field.` : `${cd.name} isn’t built. Building takes an action and tools in hand.`;
  });
  protected readonly formName = computed(() => {
    const c = this.game.state().cannon;
    return c ? this.game.def().cannon?.forms.find(f => f.id === c.form)?.name ?? c.form : '';
  });

  protected left(at: number): string { return formatRemaining(Math.max(0, at - this.game.now())); }

  ngAfterViewInit(): void { this.goBtn()?.nativeElement.focus(); }
}
