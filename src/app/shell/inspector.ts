import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { CONDITIONS, EXHAUSTION, formatRemaining, ordinal } from '../../engine/core';
import { cannonMax, handItem, hasCondition } from '../../engine/derive';
import { apply } from '../../engine/engine';
import { Game } from '../game/game';
import { Icon, Pips, sg } from '../ui/ui';

@Component({
  selector: '[fg-inspector]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Pips],
  host: { class: 'insp', 'aria-label': 'Character status' },
  template: `
    <h2 class="status-title">Character status</h2>
    <!-- Hit points -->
    <section class="health-panel" aria-label="Hit points">
      <div class="vital-label"><fg-icon name="heart" />Hit points</div>
      <div class="hp-row">
        @if (game.edit()) {
          <input class="edit-num hp-edit" type="number" min="0" [max]="max()" [value]="s().hp" aria-label="Current HP" (change)="edit('hp', $event)">
        } @else {
          <span class="hp-big num">{{ s().hp }}</span>
        }
        <span class="hp-max num">/ {{ max() }} HP</span>
        @if (game.dead()) { <span class="tag bad">Dead</span> }
        @else if (game.dying()) { <span class="tag bad">Down · death saves</span> }
        @else if (s().hp <= 0) { <span class="tag">Stable</span> }
        @else if (s().temp > 0) { <span class="tag brass" [title]="s().tempSource ? 'From ' + s().tempSource : 'Temporary HP absorb damage first'">+{{ s().temp }} temp</span> }
        @else { <span class="tag">Hit Dice {{ s().hitDice }}/{{ def().level }}</span> }
      </div>
      <div class="bar" [class.low]="s().hp <= max() / 3"><i [style.width.%]="hpPct()"></i>@if (s().temp > 0) {<i class="tmp" [style.width.%]="tempPct()"></i>}</div>
      <form class="hp-ctl" novalidate (submit)="$event.preventDefault()">
        <button class="dmg" type="button" [disabled]="!amount()" (click)="hp(-1, field)"><fg-icon name="minus" s />Damage</button>
        <input #field id="fg-hp-amt" class="num" type="number" min="1" max="999" placeholder="0" aria-label="Damage or healing amount"
          aria-describedby="hp-hint" [attr.aria-invalid]="invalid()" (input)="setAmount(field)"
          (keydown.enter)="$event.preventDefault(); hp(-1, field)" (keydown.shift.enter)="$event.preventDefault(); hp(1, field)">
        <button class="heal" type="button" [disabled]="!amount()" (click)="hp(1, field)"><fg-icon name="plus" s />Heal</button>
      </form>
      <div class="hp-hint" id="hp-hint" aria-live="polite">
        @if (invalid()) {
          <span class="bad">Use a whole number from 1 to 999.</span>
        } @else if (preview(); as next) {
          <span><code>Enter</code> <b class="bad">{{ next.damage }}</b></span>
          <span><code>Shift+Enter</code> <b class="ok">{{ next.heal }}</b></span>
        } @else if (game.edit()) {
          <span>Temp <input class="edit-num" type="number" min="0" [value]="s().temp" aria-label="Temporary HP" (change)="edit('temp', $event)"></span>
          <span>Hit Dice <input class="edit-num" type="number" min="0" [max]="def().level" [value]="s().hitDice" aria-label="Hit Dice" (change)="edit('hitDice', $event)"></span>
        } @else {
          @if (game.settings().keys) {
            <span>Shortcuts <code>−12</code> / <code>+7</code></span>
          } @else {
            <span>Enter an amount above</span>
          }
          <span>{{ s().temp > 0 ? 'Hit Dice ' + s().hitDice + '/' + def().level : 'No temp HP' }}</span>
        }
      </div>
    </section>

    <!-- Dying / dead -->
    @if (game.dying()) {
      <!-- The Play board is the one place to act on death saves; this is the status and a way there. -->
      <button class="death-mini" type="button" (click)="toDeathSaves()" [attr.aria-label]="'Death saves: ' + s().death.s + ' successes, ' + s().death.f + ' failures. Go to the death saves'">
        <span class="k"><fg-icon name="skull" s />Death saves</span>
        <span class="ds" aria-hidden="true"><b class="ok">{{ s().death.s }} ✓</b><b class="bad">{{ s().death.f }} ✗</b></span>
        <span class="go">@if (game.combat()?.deathSaveDue) {Roll now} @else {Open}<fg-icon name="arrow" s /></span>
      </button>
    } @else if (game.dead()) {
      <button class="death-mini dead" type="button" (click)="go('play')"><span class="k"><fg-icon name="skull" s />Dead</span><span class="go">Open<fg-icon name="arrow" s /></span></button>
    } @else if (s().hp <= 0 && s().death.wakesAt !== null) {
      <p class="hint">Stable and unconscious. Wakes with 1 HP in {{ remaining(s().death.wakesAt!) }} unless healed sooner.</p>
    }

    <dl class="stats">
      <div [title]="acTitle()"><dt>AC</dt><dd [class.up]="shieldUp()">{{ game.ac() }}</dd></div>
      <div [title]="speedTitle()"><dt>Speed</dt><dd>{{ game.speed() }}<small> ft</small></dd></div>
      <div title="Initiative bonus"><dt>Initiative</dt><dd>{{ sg(n().initiative) }}</dd></div>
      <div [title]="'Spell attack ' + sg(n().spellAttack)"><dt>Spell DC</dt><dd>{{ n().spellDc }}</dd></div>
    </dl>

    <!-- Concentration -->
    @if (s().conc; as c) {
      <div class="conc-card">
        <span class="k"><i></i>{{ c.readied ? 'Holding a readied spell' : 'Concentrating' }}</span>
        <b>{{ c.spell }}</b>
        <small>{{ c.endsAt === null ? 'until it ends' : remaining(c.endsAt) + ' left' }} · CON save {{ sg(n().saves.con) }} if hit</small>
        <button class="btn" type="button" [attr.aria-label]="'End concentration on ' + c.spell" (click)="game.act({ type: 'dropConcentration' })">End</button>
      </div>
      @if (s().concSaves.length) {
        <div class="callout bad conc-save">
          <p><b>CON save DC {{ s().concSaves[0] }} to keep {{ c.spell }}.</b>@if (s().concSaves.length > 1) { {{ s().concSaves.length - 1 }} more after this. }</p>
          <div class="row-btns">
            <button class="btn pri" type="button" (click)="game.rollConcSave()"><fg-icon name="dice" s />Roll d20{{ sg(n().saves.con) }}</button>
            <button class="btn" type="button" (click)="game.act({ type: 'concSave', success: true })">Passed</button>
            <button class="btn ghost" type="button" (click)="game.act({ type: 'concSave', success: false })">Failed</button>
          </div>
        </div>
      }
    }
    @for (d of condSaves(); track d.condition) {
      <div class="callout bad conc-save" role="alert">
        <p><b>{{ d.ab }} save DC {{ d.dc }} to end {{ d.name }}.</b>@if (d.magic) { It’s against magic. }</p>
        <div class="row-btns">
          <button class="btn pri" type="button" (click)="game.rollConditionSave(d.condition)"><fg-icon name="dice" s />Roll d20{{ sg(n().saves[d.ability]) }}</button>
          <button class="btn" type="button" (click)="game.act({ type: 'conditionSave', condition: d.condition, success: true })">Passed</button>
          <button class="btn ghost" type="button" (click)="game.act({ type: 'conditionSave', condition: d.condition, success: false })">Failed</button>
        </div>
      </div>
    }

    <!-- Resources -->
    <section>
      <div class="isl"><span><fg-icon name="bolt" s />Resources</span><button type="button" (click)="game.toggleEdit()">{{ game.edit() ? 'Done' : 'Edit' }}</button></div>
      <div class="res">
        @for (max of def().spellcasting.slots; track $index; let i = $index) {
          <span>{{ ordinal(i + 1) }} slots</span><fg-pips [max]="max" [on]="s().slots[i]" />
          @if (game.edit()) { <input class="edit-num" type="number" min="0" [max]="max" [value]="s().slots[i]" [attr.aria-label]="ordinal(i + 1) + '-level slots'" (change)="editSlot(i + 1, $event)"> }
          @else { <b>{{ s().slots[i] }}/{{ max }}</b> }
        }
        @for (r of pools(); track r.id) {
          <span [title]="r.name">{{ r.label }}</span><fg-pips [max]="r.max" [on]="s().resources[r.id] ?? 0" [dia]="true" />
          @if (game.edit()) { <input class="edit-num" type="number" min="0" [max]="r.max" [value]="s().resources[r.id] ?? 0" [attr.aria-label]="r.name" (change)="editRes(r.id, $event)"> }
          @else { <b>{{ s().resources[r.id] ?? 0 }}/{{ r.max }}</b> }
        }
        @if (s().sanity !== null && n().sanityMax !== null) {
          <span title="House rule: sanity">Sanity</span><fg-pips [max]="n().sanityMax!" [on]="s().sanity!" />
          @if (game.edit()) { <input class="edit-num" type="number" min="0" [max]="n().sanityMax!" [value]="s().sanity" aria-label="Sanity" (change)="edit('sanity', $event)"> }
          @else { <b>{{ s().sanity }}/{{ n().sanityMax }}</b> }
        }
      </div>
    </section>

    <!-- Consumables -->
    @if (consumables().length) {
      <section>
        <div class="isl">Consumables<button type="button" (click)="go('satchel', 'fg-supplies')">Use items</button></div>
        <div class="cons">
          @for (r of consumables(); track r.id) {
            <div><span>{{ r.name }}</span>
              @if (game.edit()) { <input class="edit-num" type="number" min="0" [max]="r.max" [value]="s().resources[r.id] ?? 0" [attr.aria-label]="r.name" (change)="editRes(r.id, $event)"> }
              @else { <b>{{ s().resources[r.id] ?? 0 }}</b> }
            </div>
          }
        </div>
      </section>
    }

    <!-- Hands -->
    @if (def().handItems.length) {
      <section>
        <div class="isl">In hand<button type="button" (click)="go('satchel')">Swap</button></div>
        <div class="hands">
          <div><small>Left</small>{{ hand('left') }}</div>
          <div><small>Right</small>{{ hand('right') }}</div>
        </div>
        @if (def().spellcasting.focusRequired) {
          @if (game.focusReady()) { <div class="okline"><fg-icon name="check" s />{{ focusLine() }}</div> }
          @else { <div class="okline warn"><fg-icon name="warn" s />No focus in hand: draw the wand or tools to cast</div> }
        }
      </section>
    }

    <!-- Companion -->
    @if (def().cannon; as cd) {
      <section>
        <div class="isl">{{ cd.name }}<button type="button" (click)="go('companion')">Workshop</button></div>
        @if (s().cannon; as c) {
          <button class="comp" type="button" (click)="go('companion')">
            <span class="ico"><fg-icon name="cog" /></span>
            <span><b>{{ formName(c.form) }}</b><small>AC {{ cd.ac }} · {{ c.size === 'tiny' ? 'tiny, in hand' : c.inRange ? 'within ' + cd.rangeFt + ' ft' : 'out of range' }}</small></span>
            <span class="r">{{ c.hp }}/{{ cannonMax() }}<small>{{ remaining(c.endsAt) }}</small></span>
          </button>
        } @else {
          <button class="chip" type="button" (click)="go('companion')"><fg-icon name="plus" s />Build {{ cd.name }}</button>
        }
      </section>
    }

    <!-- Conditions -->
    <section>
      <div class="isl">Conditions
        @if (s().inspiration) { <button type="button" class="insp-flag" title="DM inspiration: advantage on one roll. Click to spend." (click)="game.act({ type: 'setInspiration', value: false })"><fg-icon name="sparkle" s />Inspiration</button> }
        @else { <button type="button" title="The DM awarded Inspiration" (click)="game.act({ type: 'setInspiration', value: true })">+ Inspiration</button> }
      </div>
      <div class="chips">
        @for (c of s().conditions; track c.id) {
          <button class="chip cond" type="button" [attr.aria-label]="'Remove ' + name(c.id)" [title]="summary(c.id) + (c.endsAt !== null ? ' · ends in ' + remaining(c.endsAt) : '')" (click)="game.act({ type: 'toggleCondition', condition: c.id })">{{ name(c.id) }}@if (c.endsAt !== null) {<small>{{ remaining(c.endsAt) }}</small>}<fg-icon name="x" s /></button>
        }
        @if (s().exhaustion > 0) {
          <button class="chip cond" type="button" [title]="exhaustionText()" (click)="game.open({ kind: 'condition' })">Exhaustion {{ s().exhaustion }}</button>
        }
        @if (s().hidden) { <button class="chip cond" type="button" title="Hidden: attacking or being found reveals you" (click)="game.act({ type: 'setHidden', hidden: false })">Hidden<fg-icon name="x" s /></button> }
        <button class="chip" type="button" (click)="game.open({ kind: 'condition' })"><fg-icon name="plus" s />Add condition</button>
      </div>
    </section>
  `,
})
export class Inspector {
  readonly navigated = output<void>();
  protected readonly game = inject(Game);
  protected go(screen: 'play' | 'companion' | 'satchel', focusId?: string): void {
    this.navigated.emit();
    this.game.go(screen, focusId);
  }
  protected readonly s = this.game.state;
  protected readonly def = this.game.def;
  protected readonly n = this.game.n;
  /** Repeat saves due against a condition (Hold Person at the end of your turn). */
  protected readonly condSaves = computed(() => this.s().conditionSaves.map(d => ({
    ...d, ab: d.ability.toUpperCase(), name: (CONDITIONS.find(c => c.id === d.condition)?.name ?? d.condition).toLowerCase(),
  })));
  protected readonly max = this.game.hpMax;
  protected readonly sg = sg;
  protected readonly ordinal = ordinal;
  /** Empty until you type: a default number would deal damage nobody asked for. */
  protected readonly amount = signal<number | null>(null);

  protected readonly hpPct = computed(() => {
    const total = this.max() + this.s().temp;
    return total ? (Math.max(0, this.s().hp) / total) * 100 : 0;
  });
  protected readonly tempPct = computed(() => {
    const total = this.max() + this.s().temp;
    return total ? (this.s().temp / total) * 100 : 0;
  });
  protected readonly shieldUp = computed(() => this.s().effects.some(e => e.tag === 'shield'));
  protected readonly acTitle = computed(() => this.game.acParts().map(p => `${p.label} ${p.value}`).join(' + '));
  protected readonly speedTitle = computed(() => {
    const s = this.s();
    if (hasCondition(s, 'grappled') || hasCondition(s, 'restrained')) return 'Speed 0 while grappled or restrained';
    if (hasCondition(s, 'prone')) return 'Prone: crawling costs double. Stand up costs half your speed.';
    return `${this.def().speed} ft base`;
  });

  protected readonly pools = computed(() => this.def().resources
    .filter(r => !r.internal && r.recharge !== 'never')
    .map(r => ({ id: r.id, name: r.name, max: r.max, label: short(r.short) })));
  protected readonly consumables = computed(() => this.def().resources.filter(r => !r.internal && r.recharge === 'never'));

  protected readonly cannonMax = computed(() => cannonMax(this.def()));
  protected readonly focusLine = computed(() => {
    const def = this.def();
    const s = this.s();
    const firearm = def.arcaneFirearm && (s.hands.left === def.arcaneFirearm.item || s.hands.right === def.arcaneFirearm.item);
    return firearm ? `Focus ready · +${def.arcaneFirearm!.die} on one spell roll` : 'Focus ready';
  });

  protected hand(side: 'left' | 'right'): string {
    const s = this.s();
    const id = s.hands[side];
    if (!id) return 'Empty';
    const other = side === 'left' ? s.hands.right : s.hands.left;
    const item = handItem(this.def(), s, id);
    if (!item) return id === 'cannon' ? `${this.def().cannon?.name ?? 'Cannon'} (tiny)` : 'Something';
    return item.hands === 2 && other === id && side === 'right' ? `${item.label} (both)` : item.label;
  }

  protected formName(id: string): string { return this.def().cannon?.forms.find(f => f.id === id)?.name ?? id; }
  protected name(id: string): string { return CONDITIONS.find(c => c.id === id)?.name ?? id; }
  protected summary(id: string): string { return CONDITIONS.find(c => c.id === id)?.summary ?? ''; }
  protected exhaustionText(): string { return EXHAUSTION.slice(1, this.s().exhaustion + 1).join(' · '); }
  protected remaining(at: number): string { return formatRemaining(Math.max(0, at - this.game.now())); }

  protected readonly invalid = signal(false);
  protected readonly preview = computed(() => {
    const amount = this.amount();
    if (!amount) return null;
    const s = this.s();
    const hit = apply(this.def(), s, { type: 'damage', amount }).state;
    const heal = apply(this.def(), s, { type: 'heal', amount }).state;
    const dc = hit.concSaves[s.concSaves.length];
    const damage = hit.death.dead ? 'Dead' : hit.death.f > s.death.f ? '+1 failure'
      : hit.hp + ' HP' + (dc ? ' · DC ' + dc : hit.temp ? ' + ' + hit.temp + ' temp' : '');
    return { damage, heal: heal.death.dead ? 'Dead' : heal.hp + ' HP' };
  });

  protected setAmount(field: HTMLInputElement): void {
    const valid = field.validity.valid && Number.isInteger(field.valueAsNumber);
    this.invalid.set(!valid && (field.value !== '' || field.validity.badInput));
    this.amount.set(valid ? field.valueAsNumber : null);
  }

  protected hp(sign: 1 | -1, field: HTMLInputElement): void {
    const v = this.amount();
    if (!v) { this.invalid.set(true); return; }
    const applied = sign < 0 ? this.game.damage(v) : this.game.heal(v);
    if (!applied) return;
    this.amount.set(null);
    field.value = '';
    field.blur();
  }

  /** Death saves live on the Play board; take you there and focus them. */
  protected toDeathSaves(): void {
    this.go('play');
    setTimeout(() => {
      const el = document.getElementById('fg-deathboard');
      el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      el?.focus({ preventScroll: true });
    });
  }

  protected edit(field: 'hp' | 'temp' | 'hitDice' | 'exhaustion' | 'sanity', e: Event): void {
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v)) this.game.act({ type: 'edit', field, value: v }, { quiet: true });
  }
  protected editSlot(level: number, e: Event): void {
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v)) this.game.act({ type: 'editSlots', level, value: v }, { quiet: true });
  }
  protected editRes(resource: string, e: Event): void {
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v)) this.game.act({ type: 'editResource', resource, value: v }, { quiet: true });
  }
}

/** Short pool labels that fit the 44 px column. */
const SHORT: Record<string, string> = { inspiration: 'Inspire', enthralling: 'Enthral', flash: 'Flash', sanity: 'Sanity' };
function short(label: string): string {
  const words = label.replace(/^Bardic /, '').split(/\s+/);
  const first = words[0];
  const known = SHORT[first.toLowerCase()];
  if (known) return known;
  return first.length > 8 ? `${first.slice(0, 6)}.` : first;
}
