import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ABILITIES, Ability, CONDITIONS, Condition, EXHAUSTION, formatDuration, parseDuration } from '../../engine/core';
import { TurnBound } from '../../engine/state';
import { Game } from '../game/game';
import { left } from '../screens/play/format';
import { Icon } from '../ui/ui';

/** Conditions (toggle, optional duration), exhaustion 0–6 and DM Inspiration. */
@Component({
  selector: 'fg-condition',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    <div class="scrim" (click)="game.close()"></div>
    <div class="dlg mid wide cond-dlg" role="dialog" aria-modal="true" aria-labelledby="fg-cond-title">
      <div class="dlg-h">
        <span class="dlg-ico warn"><fg-icon name="warn" /></span>
        <div><h3 id="fg-cond-title">Conditions</h3><p>Click to add or end. Rolls and speed follow what’s on.</p></div>
        <button class="ib" type="button" title="Close (Esc)" aria-label="Close" (click)="game.close()"><fg-icon name="x" /></button>
      </div>

      @if (due().length) {
        <section class="cond-due" aria-label="Saves due">
          @for (d of due(); track d.condition) {
            <div class="row">
              <span class="t"><b>Save to end {{ d.name }}</b><small>{{ d.ab }} save, DC {{ d.dc }}@if (d.magic) { · against magic}</small></span>
              <span class="r">
                <button class="btn pri" type="button" (click)="game.rollConditionSave(d.condition)"><fg-icon name="dice" s />Roll {{ d.bonus }}</button>
                <button class="btn ghost" type="button" (click)="game.act({ type: 'conditionSave', condition: d.condition, success: true })">Passed</button>
                <button class="btn ghost" type="button" (click)="game.act({ type: 'conditionSave', condition: d.condition, success: false })">Failed</button>
              </span>
            </div>
          }
        </section>
      }

      <div class="cond-dur">
        <label class="fld">New conditions last
          <input class="inp" type="text" maxlength="30" placeholder="until removed" [value]="dur()" (input)="dur.set(val($event)); bound.set(null)" aria-describedby="fg-cond-dur-hint">
        </label>
        <div class="seg" role="group" aria-label="How long">
          @for (q of quick; track q) { <button type="button" [attr.aria-pressed]="!bound() && dur() === q" (click)="bound.set(null); dur.set(dur() === q ? '' : q)">{{ q }}</button> }
          @for (b of bounds; track b.label) {
            <button type="button" [attr.aria-pressed]="bound()?.boundary === b.until.boundary" [title]="b.title" (click)="pickBound(b.until)">{{ b.label }}</button>
          }
        </div>
        <span id="fg-cond-dur-hint" class="hint" [class.warn]="!bound() && dur().trim() && secs() === null">{{ durHint() }}</span>
      </div>

      <div class="cond-save">
        <label class="fld">Save to end it
          <select class="inp" [value]="saveAb()" (change)="saveAb.set(val($event))">
            <option value="">No repeat save</option>
            @for (a of abilities; track a.id) { <option [value]="a.id">{{ a.name }}</option> }
          </select>
        </label>
        @if (saveAb()) {
          <label class="fld dc">DC <input class="inp num" type="number" min="1" max="40" [value]="saveDc()" (input)="saveDc.set(+val($event))"></label>
          <div class="seg" role="group" aria-label="When you save">
            <button type="button" [attr.aria-pressed]="saveWhen() === 'end'" (click)="saveWhen.set('end')">End of each turn</button>
            <button type="button" [attr.aria-pressed]="saveWhen() === 'start'" (click)="saveWhen.set('start')">Start of each turn</button>
          </div>
          <button class="chk ok" type="button" [attr.aria-pressed]="saveMagic()" title="Gnome Cunning and similar traits give advantage against magic" (click)="saveMagic.set(!saveMagic())"><i>@if (saveMagic()) {<fg-icon name="check" s />}</i>From a spell</button>
        }
      </div>

      <input type="search" class="inp" placeholder="Filter conditions…" aria-label="Filter conditions" [value]="query()" (input)="query.set(val($event))">
      <div class="choice cond-grid">
        @for (c of list(); track c.id) {
          <button type="button" [attr.aria-pressed]="c.on" [title]="c.summary" (click)="toggle(c.id, c.on)">
            <span class="cb">@if (c.on) {<fg-icon name="check" s />}</span>
            <span><b>{{ c.name }}</b><small>{{ c.summary }}</small></span>
            <span class="cond-r">@if (c.left) {<span class="tag react">{{ c.left }}</span>} @else if (c.on) {<span class="tag">on</span>}</span>
          </button>
        } @empty { <p class="hint">No matching conditions.</p> }
      </div>

      <section class="exh" aria-label="Exhaustion">
        <div class="exh-h">
          <b>Exhaustion</b>
          <span class="qty">
            <button type="button" aria-label="One level less" [disabled]="lvl() === 0" (click)="setExhaustion(lvl() - 1)"><fg-icon name="minus" s /></button>
            <b>{{ lvl() }}</b>
            <button type="button" aria-label="One level more" [disabled]="lvl() >= 6" (click)="setExhaustion(lvl() + 1)"><fg-icon name="plus" s /></button>
          </span>
          @if (confirm6()) {
            <span class="exh-warn">Level 6 is death. <button class="btn danger" type="button" (click)="setExhaustion(6, true)">Set it anyway</button><button class="btn ghost" type="button" (click)="confirm6.set(false)">Cancel</button></span>
          } @else {
            <span class="muted">A long rest with food and water removes one level.</span>
          }
        </div>
        <ol class="exh-list">
          @for (t of levels; track $index; let i = $index) {
            <li [class.on]="i + 1 <= lvl()"><span class="num">{{ i + 1 }}</span>{{ t }}</li>
          }
        </ol>
      </section>

      <div class="foot">
        <button class="chk ok insp-chk" type="button" [attr.aria-pressed]="game.state().inspiration" title="Advantage on one attack, save or check; the DM awards it"
          (click)="game.act({ type: 'setInspiration', value: !game.state().inspiration })"><i>@if (game.state().inspiration) {<fg-icon name="check" s />}</i>DM Inspiration</button>
        <span class="l"></span>
        <button class="btn pri" type="button" (click)="game.close()">Done</button>
      </div>
    </div>
  `,
})
export class ConditionDialog {
  protected readonly game = inject(Game);
  protected readonly formatDuration = formatDuration;
  protected readonly levels = EXHAUSTION.slice(1);
  protected readonly quick = ['1 round', '1 min', '10 min', '1 h'];
  protected readonly abilities = ABILITIES;
  protected readonly bounds: { label: string; title: string; until: TurnBound }[] = [
    { label: 'end of next turn', title: 'Until the end of your next turn', until: { boundary: 'end', turns: 1 } },
    { label: 'start of next turn', title: 'Until the start of your next turn', until: { boundary: 'start', turns: 1 } },
  ];
  protected readonly dur = signal('');
  protected readonly bound = signal<TurnBound | null>(null);
  protected readonly saveAb = signal('');
  protected readonly saveDc = signal(13);
  protected readonly saveWhen = signal<'start' | 'end'>('end');
  protected readonly saveMagic = signal(true);
  protected readonly confirm6 = signal(false);

  protected readonly due = computed(() => this.game.state().conditionSaves.map(d => ({
    ...d,
    name: (CONDITIONS.find(c => c.id === d.condition)?.name ?? d.condition).toLowerCase(),
    ab: ABILITIES.find(a => a.id === d.ability)?.short ?? d.ability,
    bonus: this.game.d20Spec(this.game.n().saves[d.ability]).replace('1d20', 'd20'),
  })));
  protected readonly durHint = computed(() => {
    const b = this.bound();
    if (b) return `${b.boundary === 'end' ? 'Until the end' : 'Until the start'} of your next turn${this.game.combat() ? '' : ' (6 seconds outside combat)'}`;
    if (!this.dur().trim()) return 'Until removed';
    return this.secs() === null ? 'Can’t read that duration' : formatDuration(this.secs()!);
  });

  protected pickBound(b: TurnBound): void {
    const same = this.bound()?.boundary === b.boundary;
    this.bound.set(same ? null : b);
    if (!same) this.dur.set('');
  }

  protected readonly secs = computed(() => this.dur().trim() ? parseDuration(this.dur()) : null);
  protected readonly lvl = computed(() => this.game.state().exhaustion);
  protected readonly query = signal('');
  protected readonly list = computed(() => {
    const s = this.game.state();
    return CONDITIONS.filter(c => c.name.toLowerCase().includes(this.query().trim().toLowerCase())).map(c => {
      const on = s.conditions.find(x => x.id === c.id);
      const until = on?.until ? `${on.until.boundary} of ${on.until.turns > 1 ? 'turn after next' : 'next turn'}` : '';
      const save = on?.save ? `${on.save.ability.toUpperCase()} ${on.save.dc}` : '';
      return { ...c, on: !!on, left: [on && on.endsAt !== null ? left(on.endsAt, s.clock.now) : until, save].filter(Boolean).join(' · ') };
    });
  });

  protected val(e: Event): string { return (e.target as HTMLInputElement).value; }

  protected toggle(id: Condition, on: boolean): void {
    if (on) { this.game.act({ type: 'toggleCondition', condition: id }); return; }
    const bound = this.bound();
    if (!bound && this.dur().trim() && this.secs() === null) { this.game.toast('Can’t read that duration. Try “1 min” or “10 rounds”.', 'bad'); return; }
    const ab = this.saveAb() as Ability | '';
    const dc = Math.floor(this.saveDc());
    if (ab && !(dc >= 1 && dc <= 40)) { this.game.toast('A save DC is a number from 1 to 40.', 'bad'); return; }
    this.game.act({
      type: 'toggleCondition', condition: id,
      ...(bound ? { until: bound } : { durationSec: this.secs() }),
      ...(ab ? { save: { ability: ab, dc, when: this.saveWhen(), ...(this.saveMagic() ? { magic: true } : {}) } } : {}),
    });
  }

  protected setExhaustion(level: number, sure = false): void {
    if (level >= 6 && !sure) { this.confirm6.set(true); return; }
    this.confirm6.set(false);
    this.game.act({ type: 'setExhaustion', level });
  }
}
