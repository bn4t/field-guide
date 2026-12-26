import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { HOUR, formatClock, formatTimeOfDay, ordinal } from '../../engine/core';
import { CharacterState } from '../../engine/state';
import { Game } from '../game/game';
import { HitDice } from '../screens/play/hit-dice';
import { probe, timeChanges } from '../screens/play/probe';
import { Icon, sg } from '../ui/ui';

interface Change { label: string; from: string; to: string }

/** Short rest (1 hour, then Hit Dice) and long rest (8 hours, the 24-hour rule, food and water). */
@Component({
  selector: 'fg-rest',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, HitDice, NgTemplateOutlet],
  host: { style: 'display: contents' },
  template: `
    <div class="scrim" (click)="game.close()"></div>
    <div class="dlg mid rest-dlg" role="dialog" aria-modal="true" aria-labelledby="fg-rest-title">
      <div class="dlg-h">
        <span class="dlg-ico"><fg-icon name="moon" /></span>
        <div><h3 id="fg-rest-title">{{ kind() === 'short' ? 'Short rest' : 'Long rest' }}</h3><p>{{ subtitle() }}</p></div>
        <button class="ib" type="button" title="Close (Esc)" aria-label="Close" (click)="game.close()"><fg-icon name="x" /></button>
      </div>
      <div class="seg rest-seg" role="group" aria-label="Kind of rest">
        <button type="button" [attr.aria-pressed]="kind() === 'short'" (click)="switchTo('short')">Short rest · 1 hour</button>
        <button type="button" [attr.aria-pressed]="kind() === 'long'" (click)="switchTo('long')">Long rest · 8 hours</button>
      </div>

      <ng-template #duringRest>
        @if (changes().length) {
          <section class="rest-sec time-caution">
            <h4>During this rest</h4>
            @for (change of changes(); track $index) { <p>{{ change.text }}</p> }
          </section>
        }
      </ng-template>
      @if (kind() === 'short') {
        @if (s().rest) {
          <fg-hit-dice [inDialog]="true" />
        } @else {
          @if (!shortProbe().ok) { <div class="notice bad"><fg-icon name="warn" s />{{ shortProbe().error }}</div> }
          <section class="rest-sec">
            <h4>Comes back</h4>
            @if (shortBack().length) {
              <dl class="kv">@for (c of shortBack(); track c.label) {<dt>{{ c.label }}</dt><dd class="num">{{ c.from }} → <b>{{ c.to }}</b></dd>}</dl>
            } @else {
              <p class="hint">No spent features to recover.@if (s().hitDice && s().hp < game.hpMax()) { You can spend Hit Dice after the rest.}</p>
            }
          </section>
          <ng-container [ngTemplateOutlet]="duringRest" />
          @if (def().songOfRest; as die) {
            <button class="chk ok rest-chk" type="button" [attr.aria-pressed]="song()" (click)="song.set(!song())"><i>@if (song()) {<fg-icon name="check" s />}</i>{{ def().short }} performs Song of Rest: +1{{ die }} for everyone who spends a Hit Die</button>
          }
          <p class="hint">{{ s().hp }}/{{ game.hpMax() }} HP · {{ s().hitDice }}/{{ def().level }} Hit Dice left · d{{ def().hitDie }}{{ sg(n().mods.con) }} each</p>
          <div class="foot">
            <span class="l">{{ clock() }} → {{ shortProbe().ok ? at(shortProbe().state) : '…' }}</span>
            <button class="btn ghost" type="button" (click)="game.close()">Cancel</button>
            <button id="fg-rest-go" class="btn pri" type="button" [disabled]="!shortProbe().ok" (click)="shortRest()"><fg-icon name="moon" s />Rest 1 hour<kbd>⏎</kbd></button>
          </div>
        }
      } @else if (rested(); as r) {
        <div class="callout good">
          <p><b>Rested until {{ r }}.</b>@if (prepared()) { You can change your prepared spells for the next hour, until {{ prepUntil() }}.}</p>
          <div class="row-btns">
            @if (prepared()) { <button class="btn pri" type="button" (click)="game.go('spells')"><fg-icon name="book" s />Change prepared spells</button> }
            <button id="fg-rest-done" class="btn" [class.pri]="!prepared()" type="button" (click)="game.close()">Done</button>
          </div>
        </div>
      } @else {
        @if (longProbe(); as p) {
          @if (!p.ok) {
            <div class="notice bad"><fg-icon name="warn" s /><span>{{ p.error }}</span></div>
          }
        }
        @if (tooSoon()) {
          <button class="chk ok rest-chk" type="button" [attr.aria-pressed]="force()" (click)="force.set(!force())"><i>@if (force()) {<fg-icon name="check" s />}</i>The DM allows it anyway (ignore the 24-hour rule)</button>
        }
        <button class="chk ok rest-chk" type="button" [attr.aria-pressed]="fed()" (click)="fed.set(!fed())"><i>@if (fed()) {<fg-icon name="check" s />}</i>Had food and water @if (s().exhaustion > 0) {<span class="muted">· needed for exhaustion to drop by one</span>}</button>
        <section class="rest-sec">
          <h4>Comes back</h4>
          @if (longChanges().length) {
            <dl class="kv">@for (c of longChanges(); track c.label) {<dt>{{ c.label }}</dt><dd class="num">{{ c.from }} → <b>{{ c.to }}</b></dd>}</dl>
          } @else { <p class="hint">Everything is already full.</p> }
          <ng-container [ngTemplateOutlet]="duringRest" />
          @if (prepared()) { <p class="hint">After the rest you can change your prepared spells for 1 hour.</p> }
          <p class="hint">At least 6 of the 8 hours asleep. An hour of fighting or similar activity interrupts it.</p>
        </section>
        <div class="foot">
          <span class="l">{{ clock() }} → {{ longPreview() ? at(longPreview()!.state) : '…' }}</span>
          <button class="btn ghost" type="button" (click)="game.close()">Cancel</button>
          <button id="fg-rest-go" class="btn pri" type="button" [disabled]="!longProbe().ok" (click)="longRest()"><fg-icon name="moon" s />Sleep 8 hours<kbd>⏎</kbd></button>
        </div>
      }
    </div>
  `,
})
export class RestDialog {
  protected readonly game = inject(Game);
  protected readonly s = this.game.state;
  protected readonly def = this.game.def;
  protected readonly n = this.game.n;
  protected readonly sg = sg;

  protected readonly song = signal(true);
  protected readonly fed = signal(true);
  protected readonly force = signal(false);
  protected readonly rested = signal<string | null>(null);
  private readonly restedAt = signal<number | null>(null);

  constructor() {
    afterNextRender(() => document.getElementById('fg-rest-go')?.focus());
  }

  protected readonly kind = computed<'short' | 'long'>(() => {
    const o = this.game.overlay();
    return o?.kind === 'rest' ? o.rest : 'short';
  });
  protected readonly prepared = computed(() => this.def().spellcasting.kind === 'prepared');
  protected readonly clock = computed(() => formatClock(this.game.now()));
  protected readonly prepUntil = computed(() => formatTimeOfDay((this.restedAt() ?? this.game.now()) + HOUR));
  protected readonly subtitle = computed(() => {
    if (this.kind() === 'short') return this.s().rest ? 'Spend Hit Dice, then finish the rest.' : 'An hour of light activity: eating, reading, tending wounds.';
    return 'Eight hours, at least six asleep. Once per 24 hours.';
  });

  protected at(st: CharacterState): string { return formatClock(st.clock.now); }

  // Short rest
  private readonly songDie = computed(() => this.def().songOfRest && this.song() ? this.def().songOfRest! : null);
  protected readonly shortProbe = computed(() => probe(this.def(), this.s(), { type: 'shortRest', song: this.songDie() }));
  protected readonly shortBack = computed<Change[]>(() => {
    const s = this.s();
    const p = this.shortProbe();
    return this.def().resources.filter(r => !r.internal && r.recharge === 'short').map(r => ({
      label: r.name, from: String(s.resources[r.id] ?? 0), to: String(p.ok ? p.state.resources[r.id] ?? r.max : r.max),
    })).filter(c => c.from !== c.to);
  });

  protected readonly changes = computed(() => {
    const preview = this.kind() === 'short' ? this.shortProbe() : this.longPreview();
    return preview ? timeChanges(preview, this.game.now()) : [];
  });

  // Long rest
  protected readonly longProbe = computed(() => probe(this.def(), this.s(), { type: 'longRest', fed: this.fed(), ...(this.force() ? { force: true } : {}) }));
  protected readonly tooSoon = computed(() => probe(this.def(), this.s(), { type: 'longRest', fed: this.fed() }).code === 'long-rest-too-soon');
  /** What the rest would restore, from the engine even when it's refused for timing. */
  protected readonly longPreview = computed(() => {
    const p = probe(this.def(), this.s(), { type: 'longRest', fed: this.fed(), force: true });
    return p.ok ? p : null;
  });
  protected readonly longChanges = computed<Change[]>(() => {
    const p = this.longPreview();
    if (!p) return [];
    const a = this.s(), b = p.state, def = this.def();
    const out: Change[] = [];
    const add = (label: string, from: number | string, to: number | string) => { if (String(from) !== String(to)) out.push({ label, from: String(from), to: String(to) }); };
    add('Hit points', a.hp, b.hp);
    add('Temporary HP', a.temp, b.temp);
    add('Hit Dice', `${a.hitDice}/${def.level}`, `${b.hitDice}/${def.level}`);
    def.spellcasting.slots.forEach((max, i) => add(`${ordinal(i + 1)}-level slots`, `${a.slots[i]}/${max}`, `${b.slots[i]}/${max}`));
    for (const r of def.resources) if (r.recharge !== 'never') add(r.internal ? r.short[0].toUpperCase() + r.short.slice(1) : r.name, a.resources[r.id] ?? 0, b.resources[r.id] ?? 0);
    add('Exhaustion', a.exhaustion, b.exhaustion);
    return out;
  });

  protected switchTo(kind: 'short' | 'long'): void {
    this.game.open({ kind: 'rest', rest: kind });
    setTimeout(() => document.getElementById('fg-rest-go')?.focus());
  }

  protected shortRest(): void {
    this.game.act({ type: 'shortRest', song: this.songDie() });
  }

  protected longRest(): void {
    if (!this.game.act({ type: 'longRest', fed: this.fed(), ...(this.force() ? { force: true } : {}) })) return;
    this.restedAt.set(this.game.now());
    this.rested.set(formatClock(this.game.now()));
    setTimeout(() => document.getElementById('fg-rest-done')?.focus());
  }
}
