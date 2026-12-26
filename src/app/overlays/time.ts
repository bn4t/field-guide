import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { DAY, HOUR, MINUTE, clockParts, formatClock, formatDuration, parseDuration } from '../../engine/core';
import { longRestIn } from '../../engine/derive';
import { Game } from '../game/game';
import { probe, timeChanges } from '../screens/play/probe';
import { Icon } from '../ui/ui';

const QUICK = [
  { label: '1 min', secs: MINUTE },
  { label: '10 min', secs: 10 * MINUTE },
  { label: '1 hour', secs: HOUR },
  { label: '8 hours', secs: 8 * HOUR },
];

/** Advance the game clock (out of combat), with a preview of what ends; in edit mode, set the clock. */
@Component({
  selector: 'fg-time',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    <div class="scrim" (click)="game.close()"></div>
    <div class="dlg mid time-dlg" role="dialog" aria-modal="true" aria-labelledby="fg-time-title">
      <div class="dlg-h">
        <span class="dlg-ico"><fg-icon name="clock" /></span>
        <div><h3 id="fg-time-title">Advance time</h3><p>Now {{ clock() }}. Timers, rests and the 24-hour rule run off this clock.</p></div>
        <button class="ib" type="button" title="Close (Esc)" aria-label="Close" (click)="game.close()"><fg-icon name="x" /></button>
      </div>

      @if (refused(); as why) {
        <div class="notice bad"><fg-icon name="warn" s /><span>{{ why }}</span>
          @if (game.combat()) { <button class="btn x" type="button" (click)="game.act({ type: 'endCombat' })">End combat</button> }
        </div>
      }

      <form class="time-form" (submit)="$event.preventDefault(); go()">
        <div class="seg time-quick" role="group" aria-label="Quick spans">
          @for (q of quick; track q.secs) {
            <button type="button" [attr.aria-pressed]="!text().trim() && secs() === q.secs" (click)="pick(q.secs)">{{ q.label }}</button>
          }
        </div>
        <label class="fld">Or type a span
          <input id="fg-time-text" class="inp" type="text" maxlength="40" placeholder="e.g. 45 min, 1 h 30 min, 2 days" [value]="text()" (input)="text.set(val($event))">
        </label>
        @if (text().trim() && chosen() === null) { <p class="hint warn">Can’t read that. Try “20 min”, “3 h” or “1 day”.</p> }
        <label class="fld">Reason (for the journal)
          <input class="inp" type="text" maxlength="80" placeholder="Travel, searching, waiting…" [value]="reason()" (input)="reason.set(val($event))">
        </label>

        <section class="rest-sec">
          <h4>@if (chosen(); as c) {In {{ span(c) }} · until {{ after() }}} @else {Pick a span}</h4>
          @if (game.state().rest; as rest) {
            <p class="hint time-caution">This closes your short rest. Spend Hit Dice first. @if (rest.song && rest.spent) { {{ game.settings().physical ? 'Enter your Song of Rest roll next.' : 'Song of Rest rolls automatically.' }} }</p>
          }
          @if (endings().length) {
            <ul class="ends">@for (e of endings(); track $index) {<li [class.good]="e.tone === 'good'" [class.bad]="e.tone === 'bad'"><fg-icon [name]="e.tone === 'good' ? 'check' : 'clock'" s />{{ e.text }}</li>}</ul>
          } @else if (chosen() && !game.state().rest) {
            <p class="hint">Nothing that’s running ends in that time.</p>
          }
          @if (longRestNote(); as l) { <p class="hint">{{ l }}</p> }
        </section>

        <div class="foot">
          <span class="l">Undo is one click if you skip too far.</span>
          <button class="btn ghost" type="button" (click)="game.close()">Cancel</button>
          <button class="btn pri" type="submit" [disabled]="!ok()"><fg-icon name="clock" s />Advance{{ chosen() ? ' ' + span(chosen()!) : '' }}<kbd>⏎</kbd></button>
        </div>
      </form>

      @if (game.edit()) {
        <form class="panel time-edit" (submit)="$event.preventDefault(); setClock(day, hm)">
          <h3><fg-icon name="edit" s />Set the clock<span class="r muted">edit mode · forward runs the timers, back only moves the clock</span></h3>
          <div class="inline-form">
            <label class="fld">Day <input #day class="inp num" type="number" min="1" max="9999" [value]="parts().day" aria-label="Day"></label>
            <label class="fld">Time <input #hm class="inp num" type="time" [value]="hhmm()" aria-label="Time of day"></label>
            <button class="btn" type="submit">Set clock</button>
          </div>
        </form>
      }
    </div>
  `,
})
export class TimeDialog {
  protected readonly game = inject(Game);
  protected readonly quick = QUICK;
  protected readonly secs = signal<number | null>(10 * MINUTE);
  protected readonly text = signal('');
  protected readonly reason = signal('');

  constructor() {
    const o = this.game.overlay();
    if (o?.kind === 'time' && o.seconds) this.secs.set(o.seconds);
    afterNextRender(() => document.getElementById('fg-time-text')?.focus());
  }

  protected val(e: Event): string { return (e.target as HTMLInputElement).value; }
  protected span(s: number): string { return formatDuration(s); }

  protected readonly clock = computed(() => formatClock(this.game.now()));
  protected readonly parts = computed(() => clockParts(this.game.now()));
  protected readonly hhmm = computed(() => { const p = this.parts(); return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`; });
  protected readonly chosen = computed(() => this.text().trim() ? parseDuration(this.text()) : this.secs());
  protected readonly after = computed(() => formatClock(this.game.now() + (this.chosen() ?? 0)));

  private readonly preview = computed(() => {
    const secs = this.chosen() ?? MINUTE;
    const s = this.game.state();
    return probe(this.game.def(), s.rest ? { ...s, rest: null } : s, { type: 'advance', seconds: secs, reason: this.reason().trim() || 'time skip' });
  });
  protected readonly refused = computed(() => this.preview().ok ? null : this.preview().error);
  protected readonly ok = computed(() => this.preview().ok && this.chosen() !== null);
  protected readonly endings = computed(() => this.chosen() ? timeChanges(this.preview(), this.game.now()) : []);

  protected readonly longRestNote = computed(() => {
    const c = this.chosen();
    const until = longRestIn(this.game.state());
    if (c === null) return null;
    if (until > 0 && until <= c) return 'A long rest becomes possible again during this time.';
    return null;
  });

  protected pick(secs: number): void { this.secs.set(secs); this.text.set(''); }

  protected go(): void {
    const secs = this.chosen();
    if (secs === null) { this.game.toast('Pick or type how much time passes.', 'bad'); return; }
    this.game.moveOn({ type: 'advance', seconds: secs, reason: this.reason().trim() || 'time skip' }, () => this.game.close());
  }

  protected setClock(day: HTMLInputElement, hm: HTMLInputElement): void {
    const d = Math.floor(Number(day.value));
    const [h, m] = hm.value.split(':').map(Number);
    if (!(d >= 1) || !Number.isFinite(h) || !Number.isFinite(m)) { this.game.toast('Enter a day and a time.', 'bad'); return; }
    this.game.act({ type: 'editClock', now: (d - 1) * DAY + h * HOUR + m * MINUTE }, { quiet: true });
  }
}
