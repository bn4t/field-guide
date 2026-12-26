import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { formatClock, formatRemaining, ordinal } from '../../../engine/core';
import { CannonFormDef, RollDef } from '../../../engine/defs';
import { cannonMax, cannonToolsReady, handItems, lowestSlot } from '../../../engine/derive';
import { Action } from '../../../engine/engine';
import { Game } from '../../game/game';
import { Icon, FocusOnRender } from '../../ui/ui';
import { DAMAGE_TYPES, intVal, refusal, val } from './util';

type FormId = CannonFormDef['id'];

/** Eldritch Cannon workshop (Artillerist): build, command, repair and dismiss. */
@Component({
  selector: 'fg-workshop',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, FocusOnRender],
  host: { style: 'display: contents' },
  template: `
    @let cd = def().cannon!;
    <div class="hd">
      <h2>{{ cd.name }}’s workshop</h2>
      <p>Eldritch Cannon · AC {{ cd.ac }} · {{ max() }} HP · lasts {{ hours(cd.durationSec) }}</p>
    </div>

    @if (s().cannon; as c) {
      <div class="wk-grid">
        <section class="panel wk-state" [attr.aria-label]="cd.name">
          <div class="wk-top">
            <div class="big-stat">
              @if (game.edit()) { <input class="edit-num hp-edit" type="number" min="0" [max]="max()" [value]="c.hp" aria-label="Cannon HP (0 marks it destroyed)" (change)="editCannon('hp', $event)"> }
              @else { <b class="num">{{ c.hp }}</b> }
              <span>/ {{ max() }} HP</span>
            </div>
            @if (game.edit()) {
              <span class="wk-temp">Temp <input class="edit-num" type="number" min="0" [value]="c.temp" aria-label="Cannon temporary HP" (change)="editCannon('temp', $event)"></span>
            } @else if (c.temp > 0) {
              <span class="tag brass">+{{ c.temp }} temp</span>
            }
          </div>
          <div class="bar" [class.low]="c.hp <= max() / 3"><i [style.width.%]="hpPct()"></i>@if (c.temp > 0) {<i class="tmp" [style.width.%]="tempPct()"></i>}</div>
          <dl class="kv">
            <dt>Form</dt><dd>{{ form()?.name }}</dd>
            <dt>Time left</dt><dd class="num">
              @if (game.edit()) { <input class="edit-num" type="number" min="0" [value]="minutesLeft()" aria-label="Minutes left" (change)="editCannon('min', $event)"> min }
              @else { {{ remaining(c.endsAt) }} <span class="muted">· until {{ clock(c.endsAt) }}</span> }
            </dd>
            <dt>Build</dt><dd>{{ c.size === 'tiny' ? 'Tiny: you can carry it in one hand' : 'Small' }} · {{ c.legs ? 'legs, moves ' + cd.moveFt + ' ft' : 'no legs: stays put' }}</dd>
            <dt>Defences</dt><dd>AC {{ cd.ac }} · immune to poison and psychic damage</dd>
          </dl>
          <div class="wk-range">
            <span class="lbl">Distance</span>
            <div class="seg" role="group" aria-label="Distance to the cannon">
              <button type="button" [attr.aria-pressed]="c.inRange" (click)="range(true)">Within {{ cd.rangeFt }} ft</button>
              <button type="button" [attr.aria-pressed]="!c.inRange" (click)="range(false)">Farther</button>
            </div>
          </div>
        </section>

        <section class="panel wk-act" aria-label="Activate">
          <h3>{{ form()?.name }}<span class="r"><span class="tag acc">Bonus action</span></span></h3>
          <p class="wk-desc">{{ form()?.desc }}</p>
          <div class="wk-opts">
            <button class="otgl" type="button" [attr.aria-pressed]="move() && c.legs" [disabled]="!c.legs" [title]="c.legs ? 'Walk or climb up to ' + cd.moveFt + ' ft as part of the activation' : 'Built without legs: it can’t move'" (click)="move.set(!move())"><i><fg-icon name="check" s /></i>Move up to {{ cd.moveFt }} ft</button>
            @if (c.form === 'protector') {
              <label class="wk-amt">Temp HP
                <input id="fg-protect" class="inp num" type="number" min="1" max="99" placeholder="roll" aria-label="Protector temporary HP" [value]="protectAmt()" (input)="protectAmt.set(val($event))">
              </label>
              <button class="otgl" type="button" [attr.aria-pressed]="protectSelf()" title="You are within 10 ft of it and take the temporary HP too" (click)="protectSelf.set(!protectSelf())"><i><fg-icon name="check" s /></i>Include me</button>
            }
          </div>
          <div class="row-btns">
            <button class="btn pri" type="button" (click)="activate()"><fg-icon name="bolt" s />Activate {{ cd.name }}@if (c.form === 'protector' && !protectAmt()) {<span class="x">rolls {{ form()?.rolls?.[0]?.spec }}</span>}</button>
            @for (r of form()?.rolls ?? []; track r.label) {
              <button class="btn" type="button" (click)="rollForm(r)"><fg-icon name="dice" s />{{ r.label }} <span class="x">{{ r.kind === 'attack' ? game.attackRoll(r.spec).spec : r.spec }}</span></button>
            }
          </div>
          @if (activateWhy(); as why) { <p class="hint warn"><fg-icon name="warn" s /> {{ why }}</p> }
        </section>
      </div>

      <div class="grid2">
        <section class="panel" aria-label="Damage and repairs">
          <h3>Damage and repairs</h3>
          <form class="inline-form" (submit)="$event.preventDefault(); hurt()">
            <input id="fg-cannon-amt" class="inp num wk-n" type="number" min="1" max="999" placeholder="0" aria-label="Amount">
            <select class="sel" aria-label="Damage type" [value]="dtype()" (change)="dtype.set(val($event))">
              <option value="">Any type</option>
              @for (t of types; track t) { <option [value]="t">{{ t }}</option> }
            </select>
            <button class="btn" type="submit"><fg-icon name="minus" s />Damage</button>
            <button class="btn" type="button" (click)="repair()"><fg-icon name="plus" s />Repair</button>
          </form>
          <p class="hint">Temporary HP absorb damage first. Poison and psychic damage don’t hurt it.</p>
          @if (mending(); as m) {
            <div class="row-btns wk-mend">
              <button class="btn" type="button" [title]="m.spell + ': 1 minute, needs your focus in hand'" (click)="castMending()"><fg-icon name="wand" s />Cast {{ m.spell }}<span class="x">{{ m.roll.spec }} HP · 1 min</span></button>
              @if (mendingWhy(); as why) { <span class="hint warn">{{ why }}</span> }
              @else { <span class="hint">Out of combat only. It ends concentration.</span> }
            </div>
          }
        </section>
        <section class="panel" aria-label="Dismiss">
          <h3>Dismiss {{ cd.name }}</h3>
          <p>An action. The free build or slot isn’t refunded; build again to change form or size.</p>
          <div class="row-btns">
            @if (confirmDismiss()) {
              <button class="btn danger" type="button" fgFocus (click)="dismiss()">Dismiss {{ cd.name }}</button>
              <button class="btn ghost" type="button" (click)="confirmDismiss.set(false); back.set(true)">Keep it</button>
            } @else {
              <button class="btn" type="button" [fgFocus]="back()" (click)="back.set(false); confirmDismiss.set(true)">Dismiss…</button>
            }
          </div>
        </section>
      </div>
    } @else {
      <div class="sl">Choose a form<span>pick when you build; rebuild to change it</span></div>
      <div class="forms" role="radiogroup" aria-label="Cannon form">
        @for (f of cd.forms; track f.id) {
          <button class="wk-form" type="button" role="radio" [attr.aria-checked]="pick() === f.id" (click)="pick.set(f.id)">
            <b>{{ f.name }}</b>
            <span class="spec">{{ f.summary }}</span>
            <small>{{ f.desc }}</small>
          </button>
        }
      </div>
      <div class="wk-build-opts">
        <span class="lbl">Size</span>
        <div class="seg" role="group" aria-label="Size">
          <button type="button" [attr.aria-pressed]="size() === 'small'" (click)="size.set('small')">Small</button>
          <button type="button" [attr.aria-pressed]="size() === 'tiny'" (click)="size.set('tiny')">Tiny</button>
        </div>
        <span class="hint">{{ size() === 'tiny' ? 'Tiny: you can hold it in one hand.' : 'Small: it takes its own space.' }}</span>
        <span class="lbl">Legs</span>
        <div class="seg" role="group" aria-label="Legs">
          <button type="button" [attr.aria-pressed]="legs()" (click)="legs.set(true)">With legs</button>
          <button type="button" [attr.aria-pressed]="!legs()" (click)="legs.set(false)">No legs</button>
        </div>
        <span class="hint">{{ legs() ? 'It can walk or climb ' + cd.moveFt + ' ft when activated.' : 'It stays where you build it.' }}</span>
      </div>
      <div class="castbar">
        <span class="note">
          <span class="cost">
            <span class="cp"><b>Action</b></span>
            @if (freeBuild()) { <span class="cp">free build <b class="num">1 → 0</b></span> }
            @else if (buildSlot(); as l) { <span class="cp">{{ ordinal(l) }}-level slot <b class="num">{{ s().slots[l - 1] }} → {{ s().slots[l - 1] - 1 }}</b></span> }
            @if (toolsReady()) { <span class="cp">tools in hand</span> }
          </span>
          @if (buildWhy(); as why) { <span class="cwarn"><fg-icon name="warn" s />{{ why }}</span> }
          @else { <span class="cwarn calm">Free once per long rest, then each build costs a spell slot.</span> }
        </span>
        @if (!toolsReady() && cannonTool(); as t) {
          <button class="btn" type="button" (click)="drawTools()">Draw {{ t.label.toLowerCase() }}</button>
        }
        <button class="btn lg" type="button" [class.pri]="!buildWhy()" (click)="build()">Build {{ cd.name }}</button>
      </div>
    }
  `,
})
export class Workshop {
  protected readonly game = inject(Game);
  protected readonly s = this.game.state;
  protected readonly def = this.game.def;
  protected readonly ordinal = ordinal;
  protected readonly val = val;
  protected readonly types = DAMAGE_TYPES;

  protected readonly pick = signal<FormId>('ballista');
  protected readonly size = signal<'small' | 'tiny'>('small');
  protected readonly legs = signal(true);
  protected readonly move = signal(false);
  protected readonly protectAmt = signal('');
  protected readonly protectSelf = signal(true);
  protected readonly dtype = signal('');
  protected readonly confirmDismiss = signal(false);
  protected readonly back = signal(false);

  protected readonly max = computed(() => cannonMax(this.def()));
  protected readonly form = computed(() => {
    const c = this.s().cannon;
    return c ? this.def().cannon?.forms.find(f => f.id === c.form) ?? null : null;
  });
  protected readonly hpPct = computed(() => {
    const c = this.s().cannon;
    const total = this.max() + (c?.temp ?? 0);
    return c && total ? (c.hp / total) * 100 : 0;
  });
  protected readonly tempPct = computed(() => {
    const c = this.s().cannon;
    const total = this.max() + (c?.temp ?? 0);
    return c && total ? (c.temp / total) * 100 : 0;
  });
  protected readonly minutesLeft = computed(() => {
    const c = this.s().cannon;
    return c ? Math.max(0, Math.ceil((c.endsAt - this.game.now()) / 60)) : 0;
  });

  protected readonly toolsReady = computed(() => cannonToolsReady(this.def(), this.s()));
  protected readonly cannonTool = computed(() => handItems(this.def(), this.s()).find(h => h.cannonTool) ?? null);
  protected readonly freeBuild = computed(() => {
    const cd = this.def().cannon;
    return !!cd && (this.s().resources[cd.freeResource] ?? 0) > 0;
  });
  protected readonly buildSlot = computed(() => lowestSlot(this.s(), 1));

  private readonly buildAction = computed<Action>(() => ({ type: 'buildCannon', form: this.pick(), size: this.size(), legs: this.legs() }));
  protected readonly buildWhy = computed(() => refusal(this.def(), this.s(), this.buildAction()));

  private activateAction(amount?: number): Action {
    const c = this.s().cannon;
    const move = this.move() && !!c?.legs;
    return {
      type: 'activateCannon', ...(move ? { move: true } : {}),
      ...(c?.form === 'protector' ? { protect: { amount: amount ?? 1, self: this.protectSelf() } } : {}),
    };
  }
  protected readonly activateWhy = computed(() => refusal(this.def(), this.s(), this.activateAction(Number(this.protectAmt()) || 1)));

  protected readonly mending = computed(() => {
    const def = this.def();
    if (!def.cannon) return null;
    for (const sp of def.spells) {
      const roll = sp.rolls?.(sp.level).find(r => r.kind === 'heal' && r.cannon);
      if (roll) return { spell: sp.name, roll };
    }
    return null;
  });
  protected readonly mendingWhy = computed(() => {
    const m = this.mending();
    return m ? refusal(this.def(), this.s(), { type: 'cast', spell: m.spell }) : null;
  });

  protected remaining(at: number): string { return formatRemaining(Math.max(0, at - this.game.now())); }
  protected clock(at: number): string { return formatClock(at).replace(/^Day \d+ · /, ''); }
  protected hours(sec: number): string { return sec % 3600 === 0 ? `${sec / 3600} hour${sec === 3600 ? '' : 's'}` : `${Math.round(sec / 60)} min`; }

  // ── Actions ───────────────────────────────────────────────────

  protected build(): void {
    if (this.game.act(this.buildAction())) { this.move.set(false); this.protectAmt.set(''); }
  }

  protected drawTools(): void {
    const t = this.cannonTool();
    const s = this.s();
    if (!t) return;
    const hand = s.hands.right === null ? 'right' : s.hands.left === null ? 'left' : null;
    if (!hand) { this.game.toast('Both hands are full. Stow something first (Inventory & hands).', 'bad'); return; }
    const turn = this.game.turn();
    const free = !turn || !s.combat?.turn || (this.def().houseRules.freeDrawStow ? turn.draw : turn.object);
    this.game.act({ type: 'equip', hand, item: t.id, via: free ? 'free' : 'action' });
  }

  protected activate(): void {
    const c = this.s().cannon;
    if (!c) return;
    if (c.form === 'protector') {
      const typed = Math.floor(Number(this.protectAmt()));
      if (typed > 0) { this.fire(typed); return; }
      const why = this.activateWhy();
      if (why) { this.game.toast(why, 'bad'); return; }
      const spec = this.form()?.rolls.find(r => r.kind === 'temp')?.spec ?? this.form()?.rolls[0]?.spec;
      if (!spec) return;
      this.game.roll({ label: `${this.def().cannon!.name} · Protector temp HP`, spec, mode: 'normal', then: r => this.fire(Math.max(1, r.total)) });
      return;
    }
    this.fire();
  }

  private fire(amount?: number): void {
    if (this.game.act(this.activateAction(amount))) { this.move.set(false); this.protectAmt.set(''); }
  }

  protected rollForm(r: RollDef): void {
    const name = this.def().cannon?.name ?? 'Cannon';
    this.game.roll({
      label: `${name} · ${r.label.toLowerCase()}`,
      ...(r.kind === 'attack' ? this.game.attackRoll(r.spec) : { spec: r.spec, mode: 'normal' as const }),
      then: res => { if (r.kind === 'temp') this.protectAmt.set(String(Math.max(1, res.total))); },
    });
  }

  private amount(): number | null {
    const el = document.getElementById('fg-cannon-amt') as HTMLInputElement | null;
    const v = el ? Math.floor(Number(el.value)) : NaN;
    if (!(v > 0)) { this.game.toast('Enter an amount first.', 'bad'); el?.focus(); return null; }
    return v;
  }
  private clearAmount(): void { const el = document.getElementById('fg-cannon-amt') as HTMLInputElement | null; if (el) el.value = ''; }

  protected hurt(): void {
    const v = this.amount();
    if (v === null) return;
    const t = this.dtype();
    if (this.game.act({ type: 'damageCannon', amount: v, ...(t ? { damageType: t } : {}) })) this.clearAmount();
  }

  protected repair(): void {
    const v = this.amount();
    if (v !== null && this.game.act({ type: 'healCannon', amount: v })) this.clearAmount();
  }

  protected castMending(): void {
    const m = this.mending();
    if (!m || !this.game.act({ type: 'cast', spell: m.spell })) return;
    this.game.roll({ undoAction: 'cast', label: `${m.spell} · ${m.roll.label.toLowerCase()}`, spec: m.roll.spec, mode: 'normal', then: r => this.game.act({ type: 'healCannon', amount: Math.max(1, r.total) }) });
  }

  protected range(inRange: boolean): void {
    if (this.s().cannon?.inRange !== inRange) this.game.act({ type: 'cannonRange', inRange }, { quiet: true });
  }

  protected dismiss(): void {
    if (this.game.act({ type: 'dismissCannon' })) this.confirmDismiss.set(false);
  }

  protected editCannon(field: 'hp' | 'temp' | 'min', e: Event): void {
    const v = intVal(e);
    if (v === null) return;
    const a: Action = field === 'hp' ? { type: 'editCannon', hp: v } : field === 'temp' ? { type: 'editCannon', temp: v } : { type: 'editCannon', remainingSec: v * 60 };
    this.game.act(a, { quiet: true });
  }
}
