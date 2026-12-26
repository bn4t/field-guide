import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Game } from '../game/game';
import { Icon } from '../ui/ui';

@Component({
  selector: 'fg-roll-log',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    <section id="fg-roll-log" class="roll-log" popover="auto" aria-label="Recent rolls">
      <div class="log-head">
        <h3>Recent rolls</h3><span class="muted">Session {{ game.session()?.n }}</span>
        <button type="button" class="ib" aria-label="Close recent rolls" popovertarget="fg-roll-log" popovertargetaction="hide"><fg-icon name="x" /></button>
      </div>
      @for (roll of game.tray(); track roll.id) {
        <div class="log-row">
          <strong>{{ roll.total }}</strong>
          <div>
            <b>{{ roll.label }}</b>
            @if (roll.round) { <span class="log-round">R{{ roll.round }}</span> }
            @if (roll.nat === 20) {<em class="nat crit">NAT 20</em>} @else if (roll.nat === 1) {<em class="nat fumble">NAT 1</em>}
            <p>{{ roll.detail }}{{ roll.mode === 'normal' ? '' : ' · ' + roll.mode }}{{ roll.physical ? ' · physical' : '' }}</p>
          </div>
        </div>
      }
    </section>
  `,
})
export class RollLog {
  protected readonly game = inject(Game);
}
