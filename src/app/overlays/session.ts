import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Game } from '../game/game';
import { Icon } from '../ui/ui';

@Component({
  selector: 'fg-session-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  styles: `
    .session-form { display:grid; gap:16px; }
    .session-form p { color:var(--a-muted); line-height:1.55; }
    .session-form .fld { display:grid; gap:7px; }
    .session-form .inp { height:36px; width:100%; }
    .session-form .summary { padding:14px; border-radius:10px; background:var(--a-bg); display:grid; gap:5px; }
    .session-form .summary strong { color:var(--acc); font-size:13px; }
    .session-form .summary b, .dlg-h p { overflow-wrap:anywhere; }
  `,
  template: `
    <div class="scrim" (click)="game.close()"></div>
    <div class="dlg mid" role="dialog" aria-modal="true" aria-labelledby="session-title" aria-describedby="session-info">
      <div class="dlg-h">
        <span class="dlg-ico"><fg-icon name="scroll" /></span>
        <div>
          <h3 id="session-title">{{ ending() ? 'End this session?' : 'New session' }}</h3>
          <p>{{ game.def().short }} · {{ game.campaign() }}</p>
        </div>
        <button type="button" class="ib" aria-label="Close" (click)="game.close()"><fg-icon name="x" /></button>
      </div>
      <form class="session-form" (submit)="$event.preventDefault(); confirm()">
        @if (!ending()) {
          <label class="fld">Session name (optional)
            <input class="inp" maxlength="120" autocomplete="off" placeholder="e.g. The flooded ruins" (input)="name = $any($event.target).value">
          </label>
        }
        @if (game.session(); as active) {
          <div class="summary">
            <strong>Save for later</strong>
            <b>Session {{ active.n }}{{ active.title ? ' · ' + active.title : '' }}</b>
            <p>{{ game.state().hp }}/{{ game.hpMax() }} HP @if (game.combat(); as combat) {
              · {{ combat.round ? 'Round ' + combat.round : 'In combat' }}
            } · Resume anytime from the session menu.</p>
          </div>
        }
        <p id="session-info">
          @if (ending()) {
            The session timer will stop. You can resume this session or start a new one.
          } @else {
            Start with {{ game.def().hpMax }} HP, full resources, starting gear and blank notes. Your party stays the same.
          }
        </p>
        <div class="foot">
          <button class="btn ghost" type="button" (click)="game.close()">Cancel</button>
          <button class="btn pri" type="submit"><fg-icon [name]="ending() ? 'check' : 'play'" s />
            {{ ending() ? 'Save and end' : 'Start session' }}<kbd>⏎</kbd>
          </button>
        </div>
      </form>
    </div>
  `,
})
export class SessionDialog {
  protected readonly game = inject(Game);
  protected readonly ending = computed(() => this.game.overlay()?.kind === 'end-session');
  protected name = '';

  protected confirm(): void {
    if (this.ending()) {
      this.game.endSession();
      this.game.close();
    } else {
      this.game.startSession(this.name.trim());
      this.game.go('play');
    }
  }
}
