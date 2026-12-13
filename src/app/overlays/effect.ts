import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { formatDuration, parseDuration } from '../../engine/core';
import { Effect, EffectMods } from '../../engine/state';
import { Game } from '../game/game';
import { left, modsText } from '../screens/play/format';

interface Preset { name: string; dur: string; mods: EffectMods; why: string }
/** Common effects that change your numbers. Anything else is a plain timer with a note. */
const PRESETS: Preset[] = [
  { name: 'Bless', dur: '1 min', mods: { dice: [{ on: ['attack', 'save'], add: '1d4' }] }, why: '+1d4 to attack rolls and saving throws' },
  { name: 'Bane', dur: '1 min', mods: { dice: [{ on: ['attack', 'save'], add: '-1d4' }] }, why: '−1d4 to attack rolls and saving throws' },
  { name: 'Shield of Faith', dur: '10 min', mods: { ac: 2 }, why: '+2 AC' },
  { name: 'Haste', dur: '1 min', mods: { ac: 2, speed: { mult: 2 }, advSaves: ['dex'] }, why: '+2 AC, double speed, advantage on DEX saves' },
  { name: 'Slow', dur: '1 min', mods: { ac: -2, speed: { mult: 0.5 } }, why: '−2 AC, half speed; also −2 to DEX saves and no reactions' },
  { name: 'Longstrider', dur: '1 h', mods: { speed: { add: 10 } }, why: '+10 ft speed' },
  { name: 'Heroism', dur: '1 min', mods: { immune: ['frightened'] }, why: 'Can’t be frightened' },
  { name: 'Resistance potion', dur: '1 h', mods: { resist: ['fire'] }, why: 'Resists one damage type (edit the type below)' },
  { name: 'Stoneskin', dur: '1 h', mods: { resist: ['bludgeoning', 'piercing', 'slashing'] }, why: 'Resists nonmagical weapon damage' },
  { name: 'Silenced', dur: '10 min', mods: { silenced: true }, why: 'No spells with a verbal component' },
];
const DAMAGE = ['acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison', 'psychic', 'radiant', 'thunder'];
import { Icon } from '../ui/ui';

/** Track a custom timed effect (a potion, a curse, a DM ruling) and manage the running ones. */
@Component({
  selector: 'fg-effect',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    <div class="scrim" (click)="game.close()"></div>
    <div class="dlg mid fx-dlg" role="dialog" aria-modal="true" aria-labelledby="fg-fx-title">
      <div class="dlg-h">
        <span class="dlg-ico"><fg-icon name="sparkle" /></span>
        <div><h3 id="fg-fx-title">Effects</h3><p>Anything with a timer. It counts down on the game clock and ends by itself.</p></div>
        <button class="ib" type="button" title="Close (Esc)" aria-label="Close" (click)="game.close()"><fg-icon name="x" /></button>
      </div>

      <div class="fx-presets" role="group" aria-label="Common effects">
        @for (p of presets; track p.name) {
          <button type="button" class="chip" [attr.aria-pressed]="preset()?.name === p.name" [title]="p.why" (click)="pick(p)">{{ p.name }}</button>
        }
      </div>
      <form class="fx-add" (submit)="$event.preventDefault(); add()">
        <label class="fld">Effect
          <input id="fg-fx-name" class="inp" type="text" maxlength="120" placeholder="e.g. Potion of Climbing, Bless from Ilse" [value]="name()" (input)="name.set(val($event))">
        </label>
        <div class="fx-dur">
          <label class="fld">Lasts
            <input class="inp" type="text" maxlength="30" placeholder="1 min, 10 rounds, 1 h" [value]="dur()" [disabled]="forever()" (input)="dur.set(val($event))">
          </label>
          <div class="seg">
            @for (q of quick; track q) { <button type="button" [disabled]="forever()" [attr.aria-pressed]="!forever() && dur() === q" (click)="dur.set(q)">{{ q }}</button> }
          </div>
          <button class="chk ok" type="button" [attr.aria-pressed]="forever()" (click)="forever.set(!forever())"><i>@if (forever()) {<fg-icon name="check" s />}</i>Until removed</button>
        </div>
        @if (preset(); as p) {
          <div class="fx-mods">
            <span class="tag">Counts as</span><span>{{ modsLine() }}</span>
            @if (p.mods.resist && p.name === 'Resistance potion') {
              <label class="fld">Type
                <select class="inp" [value]="resist()" (change)="resist.set(val($event))">
                  @for (d of damage; track d) { <option [value]="d">{{ d }}</option> }
                </select>
              </label>
            }
            <button class="link" type="button" (click)="preset.set(null)">Just a timer</button>
          </div>
        }
        <label class="fld">Note (optional)
          <input class="inp" type="text" maxlength="300" placeholder="What it does" [value]="note()" (input)="note.set(val($event))">
        </label>
        <div class="foot">
          <span class="l" [class.warn]="durError()">{{ durError() ?? (forever() ? 'Stays until you remove it' : secs() ? 'Ends in ' + span(secs()!) : '') }}</span>
          <button class="btn pri" type="submit"><fg-icon name="plus" s />Track it<kbd>⏎</kbd></button>
        </div>
      </form>

      <section class="rest-sec">
        <h4>Running now</h4>
        @if (effects().length) {
          <div class="rows">
            @for (e of effects(); track e.id) {
              <div class="row">
                <span class="t"><b>{{ e.name }}</b><small>{{ detail(e) }}</small></span>
                <span class="r">
                  @if (game.edit()) {
                    <input class="edit-num fx-edit" type="text" [value]="e.endsAt === null ? '' : span(e.endsAt - game.now())" placeholder="∞" [attr.aria-label]="'Time left on ' + e.name" title="Time left, e.g. 5 min; empty = until removed" (change)="edit(e, $event)">
                  } @else {
                    <span class="num muted">{{ e.endsAt === null ? 'until removed' : remaining(e.endsAt) }}</span>
                  }
                  <button class="ib" type="button" [title]="'Remove ' + e.name" [attr.aria-label]="'Remove ' + e.name" (click)="game.act({ type: 'removeEffect', id: e.id })"><fg-icon name="trash" s /></button>
                </span>
              </div>
            }
          </div>
        } @else {
          <p class="hint">No effects running. Spells, Shield, Dodge and inspiration you give out appear here on their own.</p>
        }
      </section>
    </div>
  `,
})
export class EffectDialog {
  protected readonly game = inject(Game);
  protected readonly quick = ['1 round', '1 min', '10 min', '1 h', '8 h'];
  protected readonly name = signal('');
  protected readonly dur = signal('1 min');
  protected readonly forever = signal(false);
  protected readonly note = signal('');
  protected readonly presets = PRESETS;
  protected readonly damage = DAMAGE;
  protected readonly preset = signal<Preset | null>(null);
  protected readonly resist = signal('fire');

  protected readonly mods = computed<EffectMods | undefined>(() => {
    const p = this.preset();
    if (!p) return undefined;
    return p.name === 'Resistance potion' ? { resist: [this.resist()] } : p.mods;
  });
  protected readonly modsLine = computed(() => modsText(this.mods()));

  protected pick(p: Preset): void {
    if (this.preset()?.name === p.name) { this.preset.set(null); return; }
    this.preset.set(p);
    this.name.set(p.name === 'Resistance potion' ? `Potion of ${this.resist()} resistance` : p.name);
    this.dur.set(p.dur);
    this.forever.set(false);
  }

  constructor() {
    afterNextRender(() => document.getElementById('fg-fx-name')?.focus());
  }

  protected readonly effects = computed(() => this.game.state().effects);
  protected readonly secs = computed(() => this.dur().trim() ? parseDuration(this.dur()) : null);
  protected readonly durError = computed(() => !this.forever() && this.dur().trim() && this.secs() === null ? 'Can’t read that duration' : null);

  protected val(e: Event): string { return (e.target as HTMLInputElement).value; }
  protected span(s: number): string { return formatDuration(s); }
  protected remaining(at: number): string { return left(at, this.game.now()); }

  protected detail(e: Effect): string {
    const parts = [e.tag === 'custom' ? 'tracked' : e.tag === 'inspiration-given' ? 'inspiration' : e.tag];
    if (e.ac) parts.push(`+${e.ac} AC`);
    if (e.mods) parts.push(modsText(e.mods));
    if (e.until === 'start-of-turn') parts.push('until your next turn');
    if (e.note) parts.push(e.note);
    return parts.join(' · ');
  }

  protected add(): void {
    const name = this.name().trim();
    if (!name) { this.game.toast('Name the effect first.', 'bad'); document.getElementById('fg-fx-name')?.focus(); return; }
    const secs = this.forever() ? null : this.secs();
    if (!this.forever() && secs === null) { this.game.toast('Give a duration like “10 min”, or tick Until removed.', 'bad'); return; }
    const note = this.note().trim();
    const mods = this.mods();
    if (this.game.act({ type: 'addEffect', name, seconds: secs, ...(note ? { note } : {}), ...(mods ? { mods } : {}) })) {
      this.name.set(''); this.note.set(''); this.preset.set(null);
      document.getElementById('fg-fx-name')?.focus();
    }
  }

  protected edit(e: Effect, ev: Event): void {
    const raw = (ev.target as HTMLInputElement).value.trim();
    const secs = raw ? parseDuration(raw) : null;
    if (raw && secs === null) { this.game.toast('Can’t read that duration.', 'bad'); return; }
    this.game.act({ type: 'editEffect', id: e.id, remainingSec: secs }, { quiet: true });
  }
}
