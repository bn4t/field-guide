import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ABILITIES, CONDITIONS, Condition, formatClock, formatRemaining, ordinal, signed } from '../../engine/core';
import { cannonMax } from '../../engine/derive';
import { RollLog } from '../shell/roll-log';
import { PhysicalEntry } from '../shell/physical-entry';
import { Game } from '../game/game';
import { Command, commands, contextOf, hudSafe, rank, remember } from '../game/commands';
import { RECENT } from '../overlays/palette';
import { Toasts } from '../shell/toasts';
import { Icon, Pips } from '../ui/ui';

/**
 * The compact HUD: a separate always-on-top window for the one character at
 * the table. It shares state with the main window through the store.
 */
@Component({
  selector: 'fg-hud',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Pips, Toasts, PhysicalEntry, RollLog],
  host: { style: 'display: contents' },
  template: `
    @if (collapsed()) {
      <div #pill class="hud-pill hud-pillwin" role="region" aria-label="Compact HUD, collapsed">
        @if (def().portrait; as p) { <img [src]="p.src" alt=""> }
        <b class="num" [class.low]="low()">{{ s().hp }}/{{ max() }}</b>
        @if (s().temp) { <span class="tag brass">+{{ s().temp }}</span> }
        @if (c(); as cb) {
          <span class="sep"></span>
          <span class="tag" [class.react]="canReact()">{{ reactionLabel() }}</span>
        }
        @if (s().conc; as cc) { <span class="sep"></span><span class="tag conc">{{ cc.spell }}{{ cc.endsAt !== null ? ' ' + short(cc.endsAt) : '' }}</span> }
        @if (s().concSaves.length) { <button class="tag bad" type="button" (click)="collapsed.set(false); game.rollConcSave()">CON save DC {{ s().concSaves[0] }}</button> }
        @for (d of saves(); track d.condition) { <button class="tag bad" type="button" (click)="collapsed.set(false); game.rollConditionSave(d.condition)">{{ d.ab }} save DC {{ d.dc }}</button> }
        <button class="ib" type="button" title="Expand the HUD" aria-label="Expand the HUD" (click)="collapsed.set(false)"><fg-icon name="collapse" s /></button>
      </div>
    } @else {
      <div class="hud" role="region" [attr.aria-label]="def().short + ' HUD'">
        <div class="hud-play" [attr.inert]="game.pendingPhysical() ? '' : null">
          <div class="hud-tb">
            @if (def().portrait; as p) { <img [src]="p.src" alt=""> }
            <span class="hud-name" [title]="game.campaign()">{{ def().short }}@if (game.session(); as s) { · S{{ s.n }} } · {{ game.campaign() }}</span>
            <span class="r">
              @if (game.native) { <button class="ib" type="button" title="Open the main window" aria-label="Open the main window" (click)="game.native.windows.focusMain()"><fg-icon name="arrow" s /></button> }
              <button class="ib" type="button" title="Collapse to a pill" aria-label="Collapse to a pill" (click)="collapsed.set(true)"><fg-icon name="collapse" s /></button>
              @if (game.native && game.platform !== 'darwin') { <button class="ib" type="button" title="Close the HUD" aria-label="Close the HUD" (click)="game.native.windows.closeHud()"><fg-icon name="x" s /></button> }
            </span>
          </div>

          <div class="hud-turn" [class.calm]="!game.myTurn()" [class.bad]="game.dying() || game.dead()">
            <i></i><b>{{ turn().text }}</b><span>{{ turn().sub }}</span>
            @if (turn().btn; as b) { <button class="btn" type="button" (click)="b.run()">{{ b.label }}</button> }
          </div>

          <div class="hud-hp" [class.save-due]="s().concSaves.length || saves().length">
            <div class="top">
              <span class="big num">{{ s().hp }}</span><span class="muted">/ {{ max() }}</span>
              @if (s().temp) { <span class="tag brass" [title]="s().tempSource ? 'From ' + s().tempSource : 'Temporary HP'">+{{ s().temp }} temp</span> }
              <span class="ac" [class.up]="shieldUp()"><fg-icon name="shield" s />AC {{ game.ac() }}</span>
            </div>
            <div class="mini-bar" [class.low]="low()"><i [style.width.%]="hpPct()"></i>@if (s().temp) {<i class="tmp" [style.width.%]="tempPct()"></i>}</div>
            @if (!game.dead()) {
              <div class="hud-quick">
                <button class="btn" type="button" title="Type the damage you took, then Enter" (click)="prefill('-')"><fg-icon name="target" s />Hit</button>
                <button class="btn" type="button" title="Type the healing, then Enter" (click)="prefill('+')"><fg-icon name="heart" s />Heal</button>
              </div>
            }
          </div>

          @if (s().concSaves.length && s().conc; as cc) {
            <div class="hud-save" role="alert">
              <span><b>CON save DC {{ s().concSaves[0] }}</b> to keep {{ cc.spell }}</span>
              <button class="btn pri" type="button" (click)="game.rollConcSave()"><fg-icon name="dice" s />Roll {{ sg(game.n().saves.con) }}</button>
              <button class="btn ghost" type="button" title="You rolled at the table and passed" (click)="game.act({ type: 'concSave', success: true })">Passed</button>
              <button class="btn ghost" type="button" title="You rolled at the table and failed" (click)="game.act({ type: 'concSave', success: false })">Failed</button>
            </div>
          }

          @if (conds().length) {
            <div class="hud-conds" role="list" aria-label="Conditions">
              @for (k of conds(); track k.id) {
                <span class="chip cond" role="listitem" [title]="k.title">{{ k.name }}@if (k.left) {<small>{{ k.left }}</small>}
                  @if (k.end) { <button class="ib" type="button" [attr.aria-label]="'End ' + k.name" (click)="game.act({ type: 'toggleCondition', condition: k.id })"><fg-icon name="x" s /></button> }
                </span>
              }
            </div>
          }

          @for (d of saves(); track d.condition) {
            <div class="hud-save" role="alert">
              <span><b>{{ d.ab }} save DC {{ d.dc }}</b> to end {{ d.name }}</span>
              <button class="btn pri" type="button" (click)="game.rollConditionSave(d.condition)"><fg-icon name="dice" s />Roll {{ sg(game.n().saves[d.ability]) }}</button>
              <button class="btn ghost" type="button" (click)="game.act({ type: 'conditionSave', condition: d.condition, success: true })">Passed</button>
              <button class="btn ghost" type="button" (click)="game.act({ type: 'conditionSave', condition: d.condition, success: false })">Failed</button>
            </div>
          }

          @if (game.dying()) {
            <div class="hud-death">
              <span>Death saves</span><fg-pips [max]="3" [on]="s().death.s" [sm]="true" /><span class="pips sm bad">@for (i of [0, 1, 2]; track i) {<i [class.on]="i < s().death.f"></i>}</span>
              @if (game.deathSaveDue()) { <button class="btn pri" type="button" (click)="game.rollDeathSave()"><fg-icon name="dice" s />Roll</button> }
            </div>
          } @else if (game.dead()) {
            <div class="hud-death"><span>{{ def().short }} is dead.</span></div>
          }

          @if (c(); as cb) {
            <div class="hud-toks" role="group" aria-label="Turn tokens">
              <button type="button" class="mt a" [disabled]="!cb.turn || cb.surprised || game.incapacitated()" [class.used]="!cb.turn || cb.surprised || game.incapacitated() || cb.action" [attr.aria-pressed]="cb.action" [title]="cb.action ? 'Action used: tap to restore' : 'Action: tap to mark it used'" (click)="game.toggleToken('action')"><i></i>Action</button>
              <button type="button" class="mt b" [disabled]="!cb.turn || cb.surprised || game.incapacitated()" [class.used]="!cb.turn || cb.surprised || game.incapacitated() || cb.bonus" [attr.aria-pressed]="cb.bonus" [title]="cb.bonus ? 'Bonus action used: tap to restore' : 'Bonus action: tap to mark it used'" (click)="game.toggleToken('bonus')"><i></i>Bonus</button>
              <span class="mt m" [class.used]="game.moveLeft() === 0" [title]="'Movement left of ' + game.moveLimit() + ' ft'"><i></i>{{ game.moveLeft() }} ft</span>
              <button type="button" class="mt r" [disabled]="cb.surprised || game.incapacitated()" [class.used]="!canReact()" [attr.aria-pressed]="cb.reaction" [title]="cb.reaction ? 'Reaction used: tap to restore' : 'Reaction: tap to mark it used'" (click)="game.toggleToken('reaction')"><i></i>Reaction</button>
            </div>
          }

          @if (slots().length || pools().length) {
            <div class="hud-res" aria-label="Slots and resources">
              @for (sl of slots(); track sl.label) { <span class="hud-rg" [title]="sl.label + '-level slots: ' + sl.on + ' of ' + sl.max"><span>{{ sl.label }}</span><fg-pips [max]="sl.max" [on]="sl.on" [sm]="true" /></span> }
              @for (p of pools(); track p.id) { <span class="hud-rg" [title]="p.name + ': ' + p.on + ' of ' + p.max"><span>{{ p.label }}</span><fg-pips [max]="p.max" [on]="p.on" [sm]="true" [dia]="true" /></span> }
            </div>
          }

          <div class="hud-cards" [class.one]="cards().length === 1">
            @for (k of cards(); track k.key) {
              <div class="hc" [class.conc]="k.conc" [title]="k.title"><small>{{ k.small }}</small><b>{{ k.big }}</b><span>{{ k.side }}</span></div>
            }
          </div>
        </div>
        @if (game.pendingPhysical()) {
          <fg-physical-entry />
        } @else if (game.lastRoll(); as r) {
          <button type="button" class="hud-roll-toast" [attr.aria-label]="'Recent rolls · ' + game.rollSpeech()" popovertarget="fg-roll-log" title="View recent rolls">
            <span class="d20b" [class.crit]="r.nat === 20" [class.fumble]="r.nat === 1"><span class="num pop">{{ r.total }}</span></span>
            <span class="meta"><b>{{ r.label }}{{ r.mode === 'advantage' ? ' · adv' : r.mode === 'disadvantage' ? ' · dis' : '' }}@if (r.nat === 20) {<em class="nat crit">NAT 20</em>} @else if (r.nat === 1) {<em class="nat fumble">NAT 1</em>}</b><span>{{ r.detail }}</span></span>
            <fg-icon name="chevron-down" s />
          </button>
          <fg-roll-log />
        }
        <span class="sr" aria-live="polite" aria-atomic="true">{{ game.rollSpeech() }}</span>

        @if (!game.pendingPhysical()) {
          <fg-toasts />
          <div class="hud-foot">
            <label class="hud-q">
              <fg-icon name="search" s />
              <input #q type="text" autocomplete="off" spellcheck="false" placeholder="-12, +7, stealth, note …" aria-label="Quick command"
                [value]="query()" (input)="query.set(value($event))" (keydown.enter)="runQuick($event)" (keydown.escape)="query.set('')">
            </label>
            <button class="btn" type="button" title="Roll a d20" (click)="d20()"><fg-icon name="dice" s />d20</button>
            @if (suggestion(); as sc) {
              <p class="hud-sugg" [class.off]="!!sc.disabled"><kbd>⏎</kbd><b>{{ sc.title }}</b><span>{{ sc.disabled ?? sc.detail }}</span></p>
            } @else if (query().trim()) {
              <p class="hud-sugg off"><span>No match. Try -12, +7, 2d6+3 or note …</span></p>
            }
          </div>
        }
      </div>
    }
  `,
})
export class Hud {
  protected readonly game = inject(Game);
  protected readonly def = this.game.def;
  protected readonly s = this.game.state;
  protected readonly max = this.game.hpMax;
  protected readonly c = this.game.combat;
  protected readonly sg = signed;

  protected readonly collapsed = signal(false);
  protected readonly query = signal('');
  private readonly pill = viewChild<ElementRef<HTMLElement>>('pill');
  private readonly q = viewChild<ElementRef<HTMLInputElement>>('q');

  private readonly ctx = computed(() => contextOf(this.game));
  private readonly all = computed(() => commands(this.ctx()).filter(hudSafe));

  constructor() {
    effect(cleanup => {
      const windows = this.game.native?.windows;
      if (!windows) return;
      const pill = this.pill()?.nativeElement;
      if (!pill) { windows.setHudHeight(null); return; }
      // Timers and pending saves can wrap onto another row while collapsed.
      const observer = new ResizeObserver(() => windows.setHudHeight(pill.getBoundingClientRect().bottom + 8));
      observer.observe(pill);
      cleanup(() => observer.disconnect());
    });
    // Never carry a partially typed command over to another game.
    effect(() => { this.game.boardRevision(); this.query.set(''); });
    // ⌘K in this window: there is no room for the full palette, so use the quick input instead.
    effect(() => {
      const o = this.game.overlay();
      if (!o) return;
      untracked(() => {
        if (o.kind === 'palette') { this.collapsed.set(false); this.query.set(o.query ?? ''); queueMicrotask(() => this.q()?.nativeElement.focus()); }
        this.game.close();
      });
    });
  }

  protected readonly canReact = computed(() => !!this.game.turn()?.reaction && !this.c()?.surprised);
  protected readonly reactionLabel = computed(() => this.canReact() ? 'Reaction ready' : this.c()?.reaction ? 'Reaction used' : 'No reaction');
  protected readonly low = computed(() => this.s().hp <= this.max() / 3);
  protected readonly shieldUp = computed(() => this.s().effects.some(e => e.tag === 'shield'));
  protected readonly hpPct = computed(() => { const t = this.max() + this.s().temp; return t ? (Math.max(0, this.s().hp) / t) * 100 : 0; });
  protected readonly tempPct = computed(() => { const t = this.max() + this.s().temp; return t ? (this.s().temp / t) * 100 : 0; });

  protected readonly turn = computed<{ text: string; sub: string; btn: { label: string; run: () => void } | null }>(() => {
    const g = this.game;
    const s = this.s();
    const c = s.combat;
    const time = formatClock(s.clock.now);
    if (g.dead()) return { text: 'Dead', sub: time, btn: null };
    if (g.dying()) {
      if (g.deathSaveDue()) return { text: 'Dying', sub: 'Roll a death save', btn: null };
      return { text: 'Dying', sub: 'Save next turn', btn: c?.turn
        ? { label: 'End turn', run: () => g.act({ type: 'endTurn' }) }
        : { label: 'Start turn', run: () => g.act({ type: 'startTurn' }) } };
    }
    if (c) {
      if (c.turn) return { text: 'Your turn', sub: `Round ${c.round}`, btn: { label: 'End turn', run: () => g.act({ type: 'endTurn' }) } };
      return { text: c.round ? 'Others act' : 'Waiting for your turn', sub: c.round ? `Round ${c.round}` : c.initiative !== null ? `Initiative ${c.initiative}` : 'Roll initiative', btn: { label: 'Start turn', run: () => g.act({ type: 'startTurn' }) } };
    }
    if (s.rest) return { text: 'Short rest', sub: time, btn: null };
    const start = this.all().find(x => x.id === 'combat:start');
    return { text: 'Exploring', sub: time, btn: start && !start.disabled ? { label: 'Start combat', run: () => this.runCmd(start) } : null };
  });

  /** Conditions you have, with their timer; the 0-HP unconsciousness is shown by the death-save row instead. */
  protected readonly conds = computed(() => {
    const s = this.s();
    return s.conditions.filter(c => !(c.id === 'unconscious' && c.source === 'dying')).map(c => {
      const def = CONDITIONS.find(x => x.id === c.id);
      return {
        id: c.id as Condition, name: def?.name ?? c.id, title: def?.summary ?? '',
        left: c.endsAt !== null ? this.short(c.endsAt) : c.until ? `${c.until.boundary} of turn` : '',
        end: !c.source?.startsWith('spell:'),
      };
    });
  });

  protected readonly saves = computed(() => this.s().conditionSaves.map(d => ({
    ...d, ab: ABILITIES.find(a => a.id === d.ability)?.short ?? d.ability, name: (CONDITIONS.find(c => c.id === d.condition)?.name ?? d.condition).toLowerCase(),
  })));

  protected prefill(sign: '-' | '+'): void {
    this.collapsed.set(false);
    this.query.set(sign);
    queueMicrotask(() => { const el = this.q()?.nativeElement; if (el) { el.focus(); el.setSelectionRange(1, 1); } });
  }

  protected readonly slots = computed(() => this.def().spellcasting.slots
    .map((max, i) => ({ label: ordinal(i + 1), max, on: this.s().slots[i] ?? 0 }))
    .filter(x => x.max > 0));

  protected readonly pools = computed(() => this.def().resources
    .filter(r => !r.internal && r.recharge !== 'never' && r.max <= 10)
    .map(r => ({ id: r.id, name: r.name, label: poolLabel(r.short), max: r.max, on: this.s().resources[r.id] ?? 0 })));

  protected readonly cards = computed(() => {
    const def = this.def();
    const s = this.s();
    const now = s.clock.now;
    const out: { key: string; small: string; big: string; side: string; conc: boolean; title: string }[] = [];
    if (s.conc) out.push({ key: 'conc', small: s.conc.readied ? 'Holding a readied spell' : 'Concentrating', big: s.conc.spell, side: s.conc.endsAt !== null ? formatRemaining(s.conc.endsAt - now) : '', conc: true, title: `CON save ${signed(this.game.n().saves.con)} when you take damage` });
    if (def.cannon) {
      const cn = s.cannon;
      const form = cn ? def.cannon.forms.find(f => f.id === cn.form)?.name ?? '' : '';
      out.push(cn
        ? { key: 'cannon', small: `${def.cannon.name} · ${form}`, big: `${cn.hp}/${cannonMax(def)}${cn.temp ? ` +${cn.temp}` : ''}`, side: formatRemaining(cn.endsAt - now), conc: false, title: cn.inRange ? `Within ${def.cannon.rangeFt} ft` : 'Out of range' }
        : { key: 'cannon', small: def.cannon.name, big: 'Not built', side: (s.resources[def.cannon.freeResource] ?? 0) > 0 ? 'free build' : 'needs a slot', conc: false, title: 'Build it from the main window' });
    } else {
      const fx = s.effects.filter(e => e.endsAt !== null).sort((a, b) => a.endsAt! - b.endsAt!)[0];
      out.push(fx
        ? { key: 'fx', small: 'Effect', big: fx.name, side: formatRemaining(fx.endsAt! - now), conc: false, title: fx.note ?? fx.name }
        : { key: 'hd', small: 'Hit Dice', big: `${s.hitDice}/${def.level}`, side: `d${def.hitDie}`, conc: false, title: 'Spent on a short rest' });
    }
    return out;
  });

  protected readonly suggestion = computed<Command | null>(() => {
    const q = this.query().trim();
    if (!q) return null;
    const list = rank(this.all(), this.ctx(), q, RECENT, 12).filter(hudSafe);
    return list.find(x => !x.disabled) ?? list[0] ?? null;
  });

  protected value(e: Event): string { return (e.target as HTMLInputElement).value; }
  protected short(endsAt: number): string { return formatRemaining(endsAt - this.game.now()).replace(/ rounds?$/, 'r').replace(/ min$/, 'm').replace(/ h$/, 'h'); }

  protected runQuick(e: Event): void {
    e.preventDefault();
    const c = this.suggestion();
    if (!c) return;
    if (c.disabled) { this.game.toast(c.disabled, 'bad', false); return; }
    this.runCmd(c);
    this.query.set('');
  }

  private runCmd(c: Command): void {
    remember(RECENT, c.id);
    c.run(this.game);
  }

  protected d20(): void { this.game.roll({ label: 'd20', spec: '1d20' }); }

}

/** Short pool labels that fit the HUD row. */
function poolLabel(label: string): string {
  const t = label.replace(/^Bardic /, '').replace(/ of Genius$/, '').replace(/ Performance$/, '');
  return t.length > 9 ? t.split(' ')[0] : t;
}
