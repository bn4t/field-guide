import { ChangeDetectionStrategy, Component, afterNextRender, computed, inject, signal } from '@angular/core';
import { ordinal } from '../../engine/core';
import { lowestSlot, rollAdvice, shieldSpellUp } from '../../engine/derive';
import { Action } from '../../engine/engine';
import { Game } from '../game/game';
import { probe } from '../screens/play/probe';
import { Icon, MOD_KEY, sg, typing } from '../ui/ui';

type Step = 'roll' | 'shielded' | 'damage' | 'conc' | 'done';
const STEPS = ['Attack roll', 'Reaction', 'Damage', 'Concentration'];

/**
 * Being attacked, in one sheet: attack total → reaction (Shield, only when it
 * changes the outcome) → damage → concentration save. Works in and out of combat.
 */
@Component({
  selector: 'fg-attack',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents', '(document:keydown)': 'onKey($event)' },
  template: `
    <div class="scrim" (click)="game.close()"></div>
    <div class="dlg sheet atk-sheet" role="dialog" aria-modal="true" aria-labelledby="fg-atk-title">
      <div class="sheet-h">
        <span class="ico"><fg-icon name="target" /></span>
        <div>
          <h3 id="fg-atk-title">Incoming attack</h3>
          <input class="atk-src" type="text" maxlength="60" placeholder="Who’s attacking, with what? (optional)" aria-label="Attacker"
            [value]="src()" (input)="src.set(val($event))">
        </div>
        <button class="ib" type="button" title="Close (Esc)" aria-label="Close" (click)="game.close()"><fg-icon name="x" /></button>
      </div>

      <div class="steps" aria-hidden="true">
        @for (l of steps(); track l; let i = $index) {
          <span [class.done]="i < idx()" [class.cur]="i === idx()">@if (i < idx()) {<fg-icon name="check" s />}{{ l }}</span>
        }
      </div>

      @switch (view()) {
        @case ('roll') {
          <div class="atk-row">
            <label for="fg-atk-total">Attack total</label>
            <input id="fg-atk-total" class="num" type="number" min="-10" max="99" [value]="totalText()" (input)="totalText.set(val($event))" [attr.aria-invalid]="!!totalText() && total() === null" (keydown.enter)="acceptTotal($event)">
            @if (nat20()) { <span class="tag bad atk-tag"><fg-icon name="x" s />Natural 20</span> }
            @else if (totalText() && total() === null) { <span class="tag bad" role="alert">Whole number from −10 to 99</span> }
            @else if (total() !== null) {
              @if (hits()) { <span class="tag bad atk-tag"><fg-icon name="x" s />Hits AC {{ ac() }}</span> }
              @else { <span class="tag good atk-tag"><fg-icon name="check" s />Misses AC {{ ac() }}</span> }
            }
            <button class="chk" type="button" [attr.aria-pressed]="nat20()" (click)="nat20.set(!nat20())"><i>@if (nat20()) {<fg-icon name="check" s />}</i>Natural 20</button>
            <span class="sr" role="status">{{ verdict() }}</span>
          </div>

          <div class="acs" aria-hidden="true">
            <div class="rail"></div>
            <div class="z z1" [style.left.%]="0" [style.width.%]="sc().ac"></div>
            @if (sc().sh !== null) { <div class="z z2" [style.left.%]="sc().ac" [style.width.%]="sc().sh! - sc().ac"></div> }
            <div class="z z3" [style.left.%]="sc().sh ?? sc().ac" [style.right.%]="0"></div>
            <span class="tick" [style.left.%]="sc().ac"></span><span class="tlab" [style.left.%]="sc().ac">AC {{ ac() }} now</span>
            @if (sc().sh !== null) { <span class="tick sh" [style.left.%]="sc().sh"></span><span class="tlab sh" [style.left.%]="sc().sh">{{ acShield() }} with {{ shieldName() }}</span> }
            @if (sc().pin !== null) { <span class="pin" [style.left.%]="sc().pin"><span>{{ nat20() ? 'nat 20' : total() }}</span><i></i></span> }
            <span class="scale" style="left:0">{{ sc().lo }}</span><span class="scale" style="right:0">{{ sc().hi }}</span>
          </div>

          @switch (outcome()) {
            @case ('none') {
              <div class="preview">
                <span>Next</span><span>Enter the attack total to check it against AC. If you only know the damage, skip ahead.</span>
                @if (shieldLine(); as l) { <span>{{ shieldName() }}</span><span>{{ l }}</span> }
              </div>
              <div class="row-btns"><button class="btn" type="button" (click)="toDamage()">Skip to damage@if (game.settings().keys) {<kbd>T</kbd>}</button></div>
            }
            @case ('miss') {
              <div class="callout good">
                <p><b>{{ total() }} misses AC {{ ac() }}.</b> Nothing to spend. If the DM still calls it a hit, enter the damage.</p>
                <div class="row-btns"><button class="btn pri" type="button" (click)="game.close()">Back to the board <kbd>⏎</kbd></button><button class="btn" type="button" (click)="toDamage()">It hit anyway@if (game.settings().keys) {<kbd>T</kbd>}</button></div>
              </div>
            }
            @case ('nat20') {
              <div class="callout bad">
                <p><b>A natural 20 always hits.</b> @if (shieldOk()) { {{ shieldName() }} can’t turn it into a miss, so save the slot. } Critical hits roll double damage dice; the DM tells you the total.</p>
                <div class="row-btns"><button class="btn pri" type="button" (click)="toDamage()">Enter damage <kbd>⏎</kbd></button></div>
              </div>
            }
            @case ('shield') {
              <div class="callout">
                <p><b>{{ shieldName() }} turns this into a miss.</b> +{{ acShield()! - ac() }} AC until the start of your next turn, against this attack too. Costs your reaction and a {{ ordinal(shieldSlot() ?? 1) }}-level slot ({{ slotsLeft() }} left).</p>
                <div class="row-btns">
                  <button id="fg-atk-shield" class="btn pri" type="button" (click)="castShield()"><fg-icon name="shield" s />Cast {{ shieldName() }}@if (game.settings().keys) {<kbd>S</kbd>}</button>
                  <button class="btn" type="button" (click)="toDamage()">Take the hit@if (game.settings().keys) {<kbd>T</kbd>}</button>
                </div>
              </div>
              <div class="preview"><span>If you take it</span><span>Enter the damage, then {{ conc() ? 'a concentration save to keep ' + conc() : 'that’s it' }}. You keep the slot and your reaction.</span></div>
            }
            @case ('hit') {
              <div class="callout bad">
                <p><b>{{ total() }} hits AC {{ ac() }}.</b>
                  @if (shieldOk() && acShield() !== null) { It still hits AC {{ acShield() }} with {{ shieldName() }}. Save the slot. }
                  @else if (shieldLine(); as l) { {{ l }} }
                </p>
                <div class="row-btns"><button class="btn pri" type="button" (click)="toDamage()">Enter damage <kbd>⏎</kbd></button></div>
              </div>
            }
          }
        }

        @case ('shielded') {
          <div class="callout good">
            <p><b>{{ shieldName() }} is up: AC {{ ac() }} until your next turn.</b>
              @if (total() !== null && total()! < ac()) { The {{ total() }} misses. } Your reaction and a {{ ordinal(usedSlot() ?? 1) }}-level slot are spent ({{ usedSlotLeft() }} left). Later attacks this round also face AC {{ ac() }}.</p>
            <div class="row-btns">
              <button id="fg-atk-back" class="btn pri" type="button" (click)="game.close()">Back to the board</button>
              <button class="btn" type="button" (click)="toDamage()">It still hit@if (game.settings().keys) {<kbd>T</kbd>}</button>
              <button class="btn ghost" type="button" (click)="undoShield()"><fg-icon name="undo" s />Undo</button>
            </div>
          </div>
        }

        @case ('damage') {
          @if (!acted()) {
            <button class="link atk-back" type="button" (click)="backToTotal()">← Edit attack roll</button>
          }
          <form class="atk-row" (submit)="$event.preventDefault(); applyDamage()">
            <label for="fg-atk-dmg">Damage</label>
            <input id="fg-atk-dmg" class="num" type="number" min="1" max="999" [value]="damageText()" (input)="damageText.set(val($event))" [attr.aria-invalid]="!!damageText() && dmg() === null">
            @if (damageText() && dmg() === null) { <span class="tag bad" role="alert">Whole number from 1 to 999</span> }
            @if (dmgProbe(); as p) {
              @if (p.ok) { <span class="tag bad atk-tag num">{{ s().hp }}{{ s().temp ? ' +' + s().temp : '' }} → {{ p.state.hp }}{{ p.state.temp ? ' +' + p.state.temp : '' }} HP</span> }
            }
            @if (nat20()) { <span class="tag atk-tag">Critical</span> }
            <span class="sp"></span>
            <button class="btn pri" type="submit" [disabled]="!dmg()">Apply<kbd>⏎</kbd></button>
          </form>
          <div class="atk-type">
            <label class="fld">Type
              <select class="inp" [value]="dtype()" (change)="dtype.set(val($event))" aria-label="Damage type">
                <option value="">Any (no resistances)</option>
                @for (d of damageTypes; track d) { <option [value]="d">{{ d }}{{ typeNote(d) }}</option> }
              </select>
            </label>
            <button class="chk" type="button" [attr.aria-pressed]="melee5()" title="A hit while you’re unconscious or paralyzed from within 5 ft is a critical hit" (click)="melee5.set(!melee5())"><i>@if (melee5()) {<fg-icon name="check" s />}</i>Melee, within 5 ft</button>
            <button class="chk" type="button" [attr.aria-pressed]="drain()" title="Life drain: your HP maximum drops by the same amount until a long rest" (click)="drain.set(!drain())"><i>@if (drain()) {<fg-icon name="check" s />}</i>Lowers HP max</button>
          </div>
          @if (dmgProbe(); as p) {
            <div class="callout" [class.bad]="p.state.hp <= 0 || p.state.concSaves.length > s().concSaves.length || !p.ok">
              <p>@if (p.ok) {@for (e of p.events; track $index) {<b>{{ e.text }}</b>{{ ' ' }}}@if (p.notice) {<span>{{ p.notice }}</span>}} @else {<b>{{ p.error }}</b>}</p>
            </div>
          } @else if (conc() || s().temp) {
            <div class="preview"><span>Then</span><span>{{ conc() ? 'A concentration save to keep ' + conc() + ': DC 10 or half the damage, whichever is higher.' : 'Your ' + s().temp + ' temporary HP absorb it first.' }}</span></div>
          }
        }

        @case ('conc') {
          @if (s().conc; as c) {
            @if (flashPending(); as f) {
              <div class="callout">
                <p><b>{{ f.total }} misses DC {{ f.dc }} by {{ f.dc - f.total }}.</b> Flash of Genius adds +{{ flashBonus() }}: {{ f.total + flashBonus() }} keeps {{ c.spell }}. It uses your reaction and one of {{ flashLeft() }} uses.</p>
                <div class="row-btns">
                  <button id="fg-atk-flash" class="btn pri" type="button" (click)="useFlash()"><fg-icon name="bolt" s />Flash of Genius +{{ flashBonus() }}@if (game.settings().keys) {<kbd>S</kbd>}</button>
                  <button class="btn" type="button" (click)="concResult(false)">Lose {{ c.spell }}</button>
                </div>
              </div>
            } @else {
              <div class="callout bad">
                <p><b>Concentration save to keep {{ c.spell }}: DC {{ s().concSaves[0] }}.</b> Roll {{ conSpec() }} (Constitution).@if (flashOk()) { If it misses by {{ flashBonus() }} or less, Flash of Genius can add +{{ flashBonus() }}.}</p>
                <div class="row-btns">
                  <button id="fg-atk-conc" class="btn pri" type="button" (click)="rollConc()"><fg-icon name="dice" s />Roll CON save <span class="x">{{ conSpec() }}</span></button>
                  <button class="btn" type="button" (click)="concResult(true)">Passed</button>
                  <button class="btn ghost" type="button" (click)="concResult(false)">Failed</button>
                </div>
              </div>
            }
          }
        }

        @case ('done') {
          <div class="callout" [class.good]="tone() === 'good'" [class.bad]="tone() === 'bad'">
            <p>@for (l of summaryLines(); track $index; let first = $first) {@if (first) {<b>{{ l }}</b>} @else { {{ l }}}}</p>
            <div class="row-btns">
              <button id="fg-atk-done" class="btn pri" type="button" (click)="game.close()">Done<kbd>⏎</kbd></button>
              @if (applied() && game.canUndo()) { <button class="btn ghost" type="button" (click)="undoAll()"><fg-icon name="undo" s />Undo this hit</button> }
            </div>
          </div>
        }
      }

      <div class="sheet-foot"><span>@if (acted()) {Changes saved · <kbd>{{ mod }}Z</kbd> to undo} @else {<kbd>esc</kbd> closes without changes}</span><span><fg-icon name="scroll" s />Logged to the session journal</span></div>
    </div>
  `,
})
export class AttackSheet {
  protected readonly game = inject(Game);
  protected readonly s = this.game.state;
  protected readonly n = this.game.n;
  protected readonly ac = this.game.ac;
  protected readonly sg = sg;
  protected readonly mod = MOD_KEY;
  protected readonly ordinal = ordinal;
  /** Only the steps with a decision in them: no Reaction step without Shield, no Concentration step without a spell. */
  protected readonly steps = computed(() => STEPS.filter(l =>
    (l !== 'Reaction' || !!this.shieldSpell()) && (l !== 'Concentration' || !!this.s().conc || !!this.concBefore())));

  protected readonly step = signal<Step>('roll');
  protected readonly totalText = signal('');
  protected readonly total = computed(() => this.whole(this.totalText(), -10, 99));
  protected readonly nat20 = signal(false);
  protected readonly src = signal('');
  protected readonly damageText = signal('');
  protected readonly dmg = computed(() => this.whole(this.damageText(), 1, 999));
  protected readonly acted = signal(false);
  protected readonly usedSlot = signal<number | null>(null);
  private readonly hpBefore = signal<number | null>(null);
  private readonly concBefore = signal<string | null>(null);
  /** The hit or miss, said aloud as you type the total. */
  protected readonly verdict = computed(() => {
    if (this.nat20()) return 'Natural 20: it hits, and it’s a critical hit.';
    if (this.total() === null) return '';
    return this.hits() ? `Hits AC ${this.ac()}.` : `Misses AC ${this.ac()}.`;
  });
  /** Rules notices from what this sheet applied; it shows them itself instead of a toast. */
  private readonly notices = signal<string[]>([]);
  /** How many undo steps this sheet added, so one button can take the whole hit back. */
  protected readonly applied = signal(0);
  protected readonly flashPending = signal<{ total: number; dc: number } | null>(null);

  constructor() {
    afterNextRender(() => document.getElementById('fg-atk-total')?.focus());
  }

  protected val(e: Event): string { return (e.target as HTMLInputElement).value; }

  // ── Shield ──────────────────────────────────────────────────────
  /** A castable reaction spell that raises AC (Shield), if the character has one ready. */
  private readonly shieldSpell = computed(() => this.game.castable().find(x => x.acBonus && x.time === 'reaction') ?? null);
  protected readonly shieldName = computed(() => this.shieldSpell()?.name ?? 'Shield');
  private readonly shieldUp = computed(() => shieldSpellUp(this.s()));
  protected readonly shieldSlot = computed(() => { const sp = this.shieldSpell(); return sp ? lowestSlot(this.s(), sp.level) : null; });
  private readonly shieldProbe = computed(() => {
    const sp = this.shieldSpell();
    if (!sp || this.shieldUp()) return null;
    const slot = this.shieldSlot();
    return probe(this.game.def(), this.s(), { type: 'cast', spell: sp.name, ...(slot ? { slot } : {}) });
  });
  protected readonly shieldOk = computed(() => !!this.shieldProbe()?.ok);
  protected readonly acShield = computed(() => { const sp = this.shieldSpell(); return sp && !this.shieldUp() ? this.ac() + (sp.acBonus ?? 0) : null; });
  protected readonly slotsLeft = computed(() => { const l = this.shieldSlot(); return l ? this.s().slots[l - 1] : 0; });
  protected readonly usedSlotLeft = computed(() => { const l = this.usedSlot(); return l ? this.s().slots[l - 1] : 0; });
  /** One line on where Shield stands when the sheet isn't pitching it. */
  protected readonly shieldLine = computed(() => {
    const sp = this.shieldSpell();
    if (!sp) return null;
    if (this.shieldUp()) return `${sp.name} is already up: AC ${this.ac()} includes it.`;
    const p = this.shieldProbe();
    if (p?.ok) return `Ready: AC ${this.ac()} → ${this.acShield()} for a ${ordinal(this.shieldSlot() ?? 1)}-level slot and your reaction.`;
    return `${sp.name} isn’t available: ${p?.error ?? 'no slot or reaction'}`;
  });

  // ── Outcome ─────────────────────────────────────────────────────
  protected readonly hits = computed(() => this.nat20() || (this.total() !== null && this.total()! >= this.ac()));
  protected readonly outcome = computed<'none' | 'miss' | 'nat20' | 'shield' | 'hit'>(() => {
    const t = this.total();
    if (this.nat20()) return 'nat20';
    if (t === null) return 'none';
    if (t < this.ac()) return 'miss';
    const sh = this.acShield();
    if (this.shieldOk() && sh !== null && t < sh) return 'shield';
    return 'hit';
  });

  /** The step on screen: a resolved concentration save shows the summary. */
  protected readonly view = computed<Step>(() => {
    const st = this.step();
    return st === 'conc' && (!this.s().concSaves.length || !this.s().conc) ? 'done' : st;
  });

  /** Position in the visible steps; a hidden step's place falls to the next visible one. */
  protected readonly idx = computed(() => {
    const at = (() => {
      switch (this.view()) {
        case 'roll': return this.outcome() === 'shield' ? 1 : 0;
        case 'damage': return 2;
        case 'conc': return 3;
        default: return 4;
      }
    })();
    const shown = this.steps();
    return shown.filter(l => STEPS.indexOf(l) < at).length;
  });

  /** AC scale geometry, in percent of the rail. */
  protected readonly sc = computed(() => {
    const ac = this.ac();
    const sh = this.shieldOk() ? this.acShield() : null;
    const t = this.total();
    const lo = Math.floor(Math.min(10, ac - 4, t ?? 99) / 5) * 5;
    const hi = Math.ceil(Math.max(30, (sh ?? ac) + 4, t ?? 0) / 5) * 5;
    const x = (v: number) => ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * 100;
    return { lo, hi, ac: x(ac), sh: sh !== null ? x(sh) : null, pin: t !== null ? x(t) : this.nat20() ? 100 : null };
  });

  protected readonly conc = computed(() => this.s().conc?.spell ?? null);
  /** "d20+3", or "d20+3+1d4" with Bless. */
  protected readonly conSpec = computed(() => this.game.d20Spec(this.n().saves.con, rollAdvice(this.s(), 'save', 'con', { def: this.game.def() })).replace('1d20', 'd20').replace(/-/g, '−'));

  // ── Damage ──────────────────────────────────────────────────────
  protected readonly dmgProbe = computed(() => {
    const d = this.dmg();
    if (!d || d < 1) return null;
    return probe(this.game.def(), this.s(), this.damageAction(d));
  });

  protected readonly damageTypes = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];
  protected readonly dtype = signal('');
  protected readonly melee5 = signal(false);
  protected readonly drain = signal(false);
  /** " (resisted)" etc. next to a type the character or an effect changes. */
  protected typeNote(t: string): string {
    const d = this.game.def();
    const s = this.s();
    if (d.immunities?.includes(t)) return ' (immune)';
    const resist = d.resistances?.includes(t) || s.conditions.some(c => c.id === 'petrified') || s.effects.some(e => e.mods?.resist?.some(x => x === t || x === 'all'));
    const vuln = d.vulnerabilities?.includes(t);
    return resist && vuln ? '' : resist ? ' (resisted)' : vuln ? ' (vulnerable)' : '';
  }

  private damageAction(amount: number) {
    const src = this.src().trim();
    return {
      type: 'damage' as const, amount, ...(this.nat20() ? { crit: true } : {}), ...(src ? { source: src } : {}),
      ...(this.dtype() ? { damageType: this.dtype() } : {}), ...(this.melee5() ? { melee5: true } : {}), ...(this.drain() ? { reduceMax: true } : {}),
    };
  }

  // ── Flash of Genius on the concentration save ───────────────────
  protected readonly flashBonus = computed(() => this.game.def().flashOfGenius?.bonus ?? 0);
  protected readonly flashLeft = computed(() => { const f = this.game.def().flashOfGenius; return f ? this.s().resources[f.resource] ?? 0 : 0; });
  protected readonly flashOk = computed(() => !!this.game.def().flashOfGenius && probe(this.game.def(), this.s(), { type: 'flashOfGenius', target: 'a save' }).ok);

  // ── Summary ─────────────────────────────────────────────────────
  protected readonly summaryLines = computed(() => {
    const s = this.s();
    const lines: string[] = [];
    const before = this.hpBefore();
    if (this.game.dead()) lines.push(`${this.game.def().short} is dead.`, 'Undo is available if that was a mistake.');
    else if (s.hp <= 0 && s.death.stable) lines.push('Stable at 0 HP.');
    else if (s.hp <= 0) lines.push('You’re at 0 HP: unconscious and dying.', 'Roll a death save at the start of each of your turns.');
    else if (before !== null) lines.push(`${before} → ${s.hp} HP${s.temp ? ` (+${s.temp} temp)` : ''}.`);
    const was = this.concBefore();
    if (was) lines.push(s.conc?.spell === was ? `You kept ${was}.` : `Concentration on ${was} ended.`);
    for (const n of this.notices()) if (!lines.includes(n)) lines.push(n);
    return lines.length ? lines : ['Done.'];
  });
  protected readonly tone = computed(() => {
    const was = this.concBefore();
    if (this.s().hp <= 0 || (was && this.s().conc?.spell !== was)) return 'bad';
    return 'good';
  });

  // ── Handlers ────────────────────────────────────────────────────
  private whole(raw: string, min: number, max: number): number | null {
    const n = Number(raw);
    return raw.trim() && Number.isInteger(n) && n >= min && n <= max ? n : null;
  }

  protected acceptTotal(e: Event): void {
    e.preventDefault();
    if ((e as KeyboardEvent).repeat || (e as KeyboardEvent).isComposing) return;
    switch (this.outcome()) {
      case 'none': return;
      case 'miss': this.game.close(); return;
      // Focus the choice without spending a reaction or slot on Enter.
      case 'shield': document.getElementById('fg-atk-shield')?.focus(); return;
      default: this.toDamage();
    }
  }

  protected backToTotal(): void {
    this.step.set('roll');
    this.focusNext('fg-atk-total');
  }

  /** Apply an action whose result this sheet shows: no toast, keep its rules notice for the summary. */
  private run(a: Action): boolean {
    const p = probe(this.game.def(), this.s(), a);
    if (!this.game.act(a, { inline: true })) return false;
    this.applied.update(n => n + 1);
    if (p.ok && p.notice) this.notices.update(n => [...n, p.notice!]);
    return true;
  }

  protected undoAll(): void {
    for (let i = this.applied(); i > 0 && this.game.canUndo(); i--) this.game.undo();
    this.applied.set(0);
    this.notices.set([]);
    this.hpBefore.set(null);
    this.concBefore.set(null);
    this.acted.set(false);
    this.damageText.set('');
    this.step.set('roll');
    this.focusNext('fg-atk-total');
  }

  /** After a view change, put focus on the new view's main control (the old one is gone). */
  private focusNext(...ids: string[]): void {
    setTimeout(() => { for (const id of ids) { const el = document.getElementById(id); if (el) { el.focus(); return; } } });
  }

  protected castShield(): void {
    const sp = this.shieldSpell();
    const slot = this.shieldSlot();
    if (!sp || !this.run({ type: 'cast', spell: sp.name, ...(slot ? { slot } : {}) })) return;
    this.usedSlot.set(slot);
    this.acted.set(true);
    this.step.set('shielded');
    this.focusNext('fg-atk-back');
  }

  protected undoShield(): void {
    this.game.undo();
    this.applied.update(n => Math.max(0, n - 1));
    this.acted.set(false);
    this.notices.set([]);
    this.step.set('roll');
    this.focusNext('fg-atk-total');
  }

  protected toDamage(): void {
    this.step.set('damage');
    setTimeout(() => document.getElementById('fg-atk-dmg')?.focus());
  }

  protected applyDamage(): void {
    const d = this.dmg();
    if (!d) return;
    const before = this.s().hp;
    const conc = this.s().conc?.spell ?? null;
    if (!this.run(this.damageAction(d))) return;
    this.hpBefore.set(before);
    this.concBefore.set(conc);
    this.acted.set(true);
    this.step.set(this.s().concSaves.length ? 'conc' : 'done');
    this.focusNext('fg-atk-conc', 'fg-atk-done');
  }

  protected rollConc(): void {
    const s = this.s();
    const dc = s.concSaves[0];
    const f = this.flashOk() ? this.game.def().flashOfGenius! : null;
    const adv = rollAdvice(s, 'save', 'con', { def: this.game.def() });
    const mode = adv.mode !== 'normal' && this.game.rollMode() === 'normal' ? adv.mode : undefined;
    this.game.roll({
      label: `CON save · keep ${s.conc?.spell ?? 'concentration'} (DC ${dc})`, spec: this.game.d20Spec(this.n().saves.con, adv), ...(mode ? { mode } : {}),
      then: r => {
        if (r.total >= dc) this.concResult(true);
        else if (f && r.total + f.bonus >= dc) { this.flashPending.set({ total: r.total, dc }); this.focusNext('fg-atk-flash'); }
        else this.concResult(false);
      },
    });
  }

  protected useFlash(): void {
    const spell = this.s().conc?.spell ?? 'concentration';
    if (!this.run({ type: 'flashOfGenius', target: `my CON save to keep ${spell}` })) return;
    this.concResult(true);
  }

  protected concResult(success: boolean): void {
    this.flashPending.set(null);
    this.run({ type: 'concSave', success });
    this.focusNext('fg-atk-conc', 'fg-atk-done');
  }

  onKey(e: KeyboardEvent): void {
    if (e.repeat || e.isComposing || !this.game.settings().keys || this.game.pendingPhysical() ||
        (typing(e.target) && (e.target as HTMLElement).id !== 'fg-atk-total') || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const st = this.view();
    if (k === 's') {
      if (st === 'roll' && this.outcome() === 'shield') { e.preventDefault(); this.castShield(); }
      else if (st === 'conc' && this.flashPending()) { e.preventDefault(); this.useFlash(); }
    } else if (k === 't' && (st === 'roll' || st === 'shielded')) {
      e.preventDefault();
      this.toDamage();
    }
  }
}
