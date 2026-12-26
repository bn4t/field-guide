import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { ordinal } from '../../engine/core';
import { RollDef, SpellDef } from '../../engine/defs';
import { bonusSpellConflict, holds, lowestSlot, prepareWindowOpen, preparedLimit } from '../../engine/derive';
import { Action } from '../../engine/engine';
import { Wiki } from '../game/wiki';
import { Game } from '../game/game';
import { Icon, Pips, sg, typing } from '../ui/ui';
import { RayResolver } from './reference/ray-resolver';
import { abilityShort, groupName, levelName, refusal, shortComponents, shortDuration, timeLabel, val } from './reference/util';

type CastAction = Extract<Action, { type: 'cast' }>;

interface Done {
  spell: string;
  label: string;
  slot: number;
  from: number;
  ritual: boolean;
  readied: boolean;
  time: string;
  rays: number;
}

interface CostPart { t: string; b?: string; cls?: string }

@Component({
  selector: '[fg-spells]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Pips, RayResolver],
  host: { class: 'content', '(document:keydown)': 'onKey($event)' },
  template: `
    @let sp = spell();
    <header class="board-heading spellbook-heading"><h1>Spellbook</h1><span>{{ def().className }} · Level {{ def().level }}</span></header>
    <div class="split">
      <div class="slist">
        <div class="search" (click)="q.focus()">
          <fg-icon name="search" s />
          <input #q type="text" placeholder="Filter spells" aria-label="Filter spells" autocomplete="off" spellcheck="false"
            [value]="query()" (input)="query.set(val($event)); syncSelection()" (keydown)="onSearchKey($event)">
          @if (query()) {
            <button class="ib" type="button" aria-label="Clear spell search" (click)="query.set(''); syncSelection(); q.focus()"><fg-icon name="x" s /></button>
          } @else if (game.settings().keys) { <kbd>/</kbd> }
        </div>
        <div class="filt" role="group" aria-label="Spell filters">
          @if (prepared()) {
            <button type="button" [attr.aria-pressed]="prepOnly()" [title]="prepOnly() ? 'Showing what you can cast. Click to see every spell and change what is prepared.' : 'Showing every spell. Click to show only prepared ones.'" (click)="prepFilter.set(!prepOnly()); syncSelection()">Prepared {{ s().prepared.length }}/{{ limit() }}</button>
          }
          <button type="button" [attr.aria-pressed]="concOnly()" title="Concentration spells only" (click)="concOnly.set(!concOnly()); syncSelection()">Conc.</button>
          @if (def().spellcasting.ritual) {
            <button type="button" [attr.aria-pressed]="ritualOnly()" title="Ritual spells only" (click)="ritualOnly.set(!ritualOnly()); syncSelection()">Ritual</button>
          }
        </div>
        <p class="slegend" aria-hidden="true"><span class="tag react">R</span>reaction <span class="tag">B</span>bonus action <span class="tag">C</span>concentration @if (def().spellcasting.ritual) {<span class="tag">Rit</span>ritual }<fg-icon name="pin" s />always prepared</p>
        <div #results class="slist-scroll">
          @for (g of groups(); track g.level) {
            <div class="sg"><span>{{ g.title }}</span>@if (g.max) { <fg-pips [max]="g.max" [on]="g.on" [sm]="true" /> }</div>
            @for (x of g.spells; track x.name) {
              <div class="sit-row" [class.off]="!castableSet().has(x.name)">
                <button class="sit" [title]="x.name" type="button" [attr.aria-current]="x.name === sp.name" (click)="select(x); readOnPhone()">
                  <span class="sn">{{ x.name }}</span>
                  <span class="sr">{{ badgeWords(x) }}</span>
                  <span class="r" aria-hidden="true">
                    @if (!castableSet().has(x.name)) { <span class="tag dimtag">{{ offTag(x) }}</span> }
                    @if (x.time === 'reaction') { <span class="tag react" title="Reaction">R</span> }
                    @if (x.time === 'bonus') { <span class="tag" title="Bonus action">B</span> }
                    @if (s().conc?.spell === x.name) { <span class="tag conc" title="You are concentrating on it">Active</span> }
                    @else if (x.conc) { <span class="tag" title="Concentration">C</span> }
                    @if (x.ritual && def().spellcasting.ritual) { <span class="tag" title="Ritual">Rit</span> }
                    @if (x.always) { <span class="pin" title="Always prepared"><fg-icon name="pin" s /></span> }
                  </span>
                </button>
                @if (showPrep() && x.level > 0 && !x.always) {
                  <button class="prep" type="button" [attr.aria-pressed]="s().prepared.includes(x.name)"
                    [attr.aria-label]="(s().prepared.includes(x.name) ? 'Unprepare ' : 'Prepare ') + x.name"
                    [title]="s().prepared.includes(x.name) ? 'Prepared: click to unprepare' : 'Not prepared: click to prepare'"
                    (click)="togglePrep(x)"><fg-icon name="check" s /></button>
                }
              </div>
            }
          }
        </div>
        @if (showPrep()) { <p class="hint prep-hint">{{ prepHint() }}</p> }
      </div>

      @if (!visible().length) {
        <div class="spell-empty">
          <h3>No matching spells</h3>
          <p>Try another name or clear your filters.</p>
          <button type="button" class="btn" (click)="clearFilters()">Show all spells</button>
          @if (query().trim()) { <button type="button" class="link" (click)="reference(query().trim())">Search all spells in Wiki →</button> }
        </div>
      } @else {
      <div #details class="sdet" tabindex="-1">
        <button class="text-action browse-spells" type="button" (click)="q.focus(); q.scrollIntoView({ block: 'center' })"><fg-icon name="search" s />Browse spells</button>
        <div>
          <div class="eb">{{ levelName(sp.level) }} · {{ sp.school }}
            @if (sp.always) { <span class="tag"><fg-icon name="pin" s />Always prepared</span> }
            @if (sp.conc) { <span class="tag conc">Concentration</span> }
            @if (sp.ritual && def().spellcasting.ritual) { <span class="tag">Ritual</span> }
            @if (!castableSet().has(sp.name)) { <span class="tag bad">{{ offTitle(sp) }}</span> }
          </div>
          <div class="spell-name">
            <h2>{{ sp.name }}</h2>
            <button type="button" class="link" (click)="reference(sp.name)" title="Read the full spell in the Wiki"><fg-icon name="book" s /> Wiki</button>
          </div>
        </div>
        <div class="sgrid">
          <div><small>Casting time</small><b>{{ timeLabel(sp.time, sp.castSeconds) }}</b></div>
          <div><small>Range</small><b [title]="sp.range">{{ sp.range }}</b></div>
          <div><small>Duration</small><b [title]="sp.duration">{{ shortDuration(sp.duration) }}</b></div>
          <div><small>Components</small><b [title]="sp.components">{{ shortComponents(sp.components) }}</b></div>
          <div><small>{{ effect().label }}</small><b class="mono">{{ effect().value }}</b></div>
        </div>
        @if (sp.trigger) { <p class="hint">Reaction {{ sp.trigger }}.</p> }
        <p class="sdesc">{{ sp.desc }}</p>

        @if (s().readied?.spell === sp.name) {
          <div class="callout">
            <p><b>Holding {{ sp.name }}.</b> Release it with your reaction when {{ s().readied!.trigger }}. It ends if you lose concentration or the round passes.</p>
            <div class="row-btns"><button class="btn pri" type="button" (click)="game.act({ type: 'releaseReadied' })">Release {{ sp.name }}</button></div>
          </div>
        }

        @if (rays(); as r) {
          <fg-ray-resolver [spell]="sp.name" [count]="r.count" [attack]="game.n().spellAttack" [damage]="r.damage" [wandDamage]="r.wand" [wandDie]="def().arcaneFirearm?.die ?? ''" [damageType]="r.type" />
        } @else if (rolls().length) {
          <div class="row-btns">
            @for (r of rolls(); track r.label) {
              <button class="btn" type="button" (click)="rollIt(r)"><fg-icon name="dice" s />{{ r.label }} <span class="x">{{ r.kind === 'attack' ? game.attackRoll(r.spec, spell().range === 'Touch').spec : r.spec }}</span></button>
            }
          </div>
        }
        @if (offer(); as o) {
          <div class="row-btns sp-offer">
            <span class="muted">Rolled {{ o.total }}.</span>
            @if (o.cannon) {
              <button class="btn" type="button" (click)="applyOffer()"><fg-icon name="cog" s />Repair {{ def().cannon?.name }} +{{ o.total }}</button>
            } @else {
              <button class="btn" type="button" (click)="applyOffer()"><fg-icon name="heart" s />Heal yourself +{{ o.total }}</button>
            }
            <button class="btn ghost" type="button" (click)="offer.set(null)">It was for someone else</button>
          </div>
        }

        @if (extras().length) {
          <div class="spx">@for (x of extras(); track x.title) { <div><b>{{ x.title }}</b>{{ x.text }}</div> }</div>
        }

        @if (done(); as d) {
          <div class="castbar cast-done">
            <span class="ok"><fg-icon name="check" s /></span>
            <span class="note"><b>{{ doneTitle() }}</b> {{ doneDetail() }}</span>
            @if (canUndoCast()) { <button class="btn ghost" type="button" (click)="undoCast()"><fg-icon name="undo" s />Undo cast</button> }
            <button class="btn pri lg" type="button" (click)="finish()">Done</button>
          </div>
        } @else {
          <div class="cast-wrap">
            @if (sp.targets === 'self-or-other' || canRitual() || canReady()) {
              <div class="castopts">
                @if (sp.targets === 'self-or-other') {
                  <span class="lbl">Target</span>
                  <div class="seg" role="group" aria-label="Target">
                    <button type="button" [attr.aria-pressed]="target() === 'self'" (click)="target.set('self')">Me</button>
                    <button type="button" [attr.aria-pressed]="target() === 'other'" (click)="target.set('other')">Someone else</button>
                  </div>
                }
                @if (canRitual()) {
                  <button class="otgl" type="button" [attr.aria-pressed]="ritual()" [disabled]="!!game.combat()" [title]="game.combat() ? 'A ritual takes 10 minutes longer: not in combat' : 'Cast as a ritual: 10 minutes longer, no slot'" (click)="ritual.set(!ritual()); readying.set(false)"><i><fg-icon name="check" s /></i>As a ritual<span class="muted">+10 min, no slot</span></button>
                }
                @if (canReady()) {
                  <button class="otgl" type="button" [attr.aria-pressed]="readying()" title="Ready the spell: spend your action and slot now, release it with your reaction on a trigger" (click)="toggleReady()"><i><fg-icon name="check" s /></i>Ready instead</button>
                  @if (readying()) {
                    <input #trig class="inp trig" type="text" placeholder="When the goblin steps out…" aria-label="Trigger for the readied spell" [value]="trigger()" (input)="trigger.set(val($event))" (keydown.enter)="doCast()">
                  }
                }
              </div>
            }
            <div class="castbar">
              @if (sp.level > 0 && !ritual()) {
                <div class="seg" role="group" aria-label="Slot level">
                  @for (l of slotLevels(); track l.level) {
                    <button type="button" [attr.aria-pressed]="slot() === l.level" [disabled]="!l.ok" [title]="l.title" (click)="slotPick.set(l.level)">{{ ordinal(l.level) }}</button>
                  }
                </div>
              }
              <span class="note">
                <span class="cost">@for (p of cost(); track $index) {<span class="cp" [class.cc]="p.cls === 'cc'">{{ p.t }}@if (p.b) {<b class="num">{{ p.b }}</b>}</span>}</span>
                @if (blocked(); as why) { <span class="cwarn"><fg-icon name="warn" s />{{ why }}</span> }
              </span>
              <button class="btn lg" type="button" [class.pri]="!blocked()" (click)="doCast()">{{ readying() ? 'Ready' : 'Cast' }} {{ sp.name }}</button>
            </div>
          </div>
        }
      </div>
      }
    </div>
  `,
})
export class SpellsScreen {
  protected readonly game = inject(Game);
  protected readonly s = this.game.state;
  protected readonly def = this.game.def;
  protected readonly ordinal = ordinal;
  protected readonly levelName = levelName;
  protected readonly timeLabel = timeLabel;
  protected readonly shortDuration = shortDuration;
  protected readonly shortComponents = shortComponents;
  protected readonly val = val;

  private readonly q = viewChild<ElementRef<HTMLInputElement>>('q');
  private readonly trig = viewChild<ElementRef<HTMLInputElement>>('trig');

  protected readonly query = signal('');
  /** null = automatic: show everything right after a long rest or in edit mode, otherwise only what's castable. */
  protected readonly prepFilter = signal<boolean | null>(null);
  protected readonly concOnly = signal(false);
  protected readonly ritualOnly = signal(false);
  private readonly picked = this.game.selectedSpell;
  private readonly wiki = inject(Wiki);
  protected reference(name: string): void {
    this.wiki.open(name);
    this.wiki.category.set('Spells');
    this.game.go('wiki');
  }
  protected readonly slotPick = signal<number | null>(null);
  protected readonly ritual = signal(false);
  protected readonly target = signal<'self' | 'other'>('self');
  protected readonly readying = signal(false);
  protected readonly trigger = signal('');
  protected readonly done = signal<Done | null>(null);
  protected readonly offer = signal<{ total: number; cannon: boolean; spell: string } | null>(null);

  protected readonly prepared = computed(() => this.def().spellcasting.kind === 'prepared');
  protected readonly limit = computed(() => preparedLimit(this.def()));
  protected readonly castableSet = computed(() => new Set(this.game.castable().map(x => x.name)));

  /** Display default only: the engine decides whether a change is allowed. */
  private readonly prepWindow = computed(() => prepareWindowOpen(this.s()));
  protected readonly prepOnly = computed(() => this.prepared() && (this.prepFilter() ?? !(this.prepWindow() || this.game.edit())));
  protected readonly showPrep = computed(() => this.prepared() && !this.prepOnly());
  protected readonly prepHint = computed(() =>
    this.game.edit() ? 'Edit mode: prepare and unprepare freely.'
      : this.prepWindow() ? 'You finished a long rest within the hour: change prepared spells now.'
        : 'Prepared spells change when you finish a long rest. Edit mode corrects the list.');

  protected readonly visible = computed(() => {
    const q = this.query().trim().toLowerCase();
    const set = this.castableSet();
    return this.def().spells.filter(x =>
      (!this.prepOnly() || set.has(x.name)) &&
      (!this.concOnly() || x.conc) &&
      (!this.ritualOnly() || x.ritual) &&
      (!q || `${x.name} ${x.school} ${x.summary}`.toLowerCase().includes(q)));
  });

  protected readonly groups = computed(() => {
    const s = this.s();
    const slots = this.def().spellcasting.slots;
    const vis = this.visible();
    const levels = [...new Set(this.def().spells.map(x => x.level))].sort((a, b) => a - b);
    return levels.map(level => ({
      level, title: groupName(level),
      max: level > 0 ? slots[level - 1] ?? 0 : 0,
      on: level > 0 ? s.slots[level - 1] ?? 0 : 0,
      spells: vis.filter(x => x.level === level),
    })).filter(g => g.spells.length);
  });

  protected readonly spell = computed<SpellDef>(() => {
    const all = this.def().spells;
    const name = this.picked();
    const set = this.castableSet();
    return all.find(x => x.name === name && (!this.prepOnly() || set.has(x.name)))
      ?? all.find(x => x.featured && set.has(x.name))
      ?? all.find(x => set.has(x.name))
      ?? all[0];
  });

  protected readonly wandHeld = computed(() => {
    const f = this.def().arcaneFirearm;
    return !!f && holds(this.s(), f.item);
  });

  protected readonly slotLevels = computed(() => {
    const sp = this.spell();
    const s = this.s();
    return this.def().spellcasting.slots.map((max, i) => {
      const level = i + 1;
      const left = s.slots[i] ?? 0;
      const ok = level >= sp.level && left > 0;
      return { level, ok, title: level < sp.level ? `${sp.name} needs a ${ordinal(sp.level)}-level slot or higher` : `${left} of ${max} left` };
    });
  });

  /** Slot the cast would use (0 for cantrips and rituals, or when none is left). */
  protected readonly slot = computed(() => {
    const sp = this.spell();
    if (sp.level === 0 || this.ritual()) return 0;
    const s = this.s();
    const p = this.slotPick();
    if (p && p >= sp.level && (s.slots[p - 1] ?? 0) > 0) return p;
    return lowestSlot(s, sp.level) ?? 0;
  });

  private readonly allRolls = computed<RollDef[]>(() => {
    const sp = this.spell();
    return sp.rolls?.(this.slot() || sp.level) ?? [];
  });
  /** Arcane Firearm variants only while the wand is in hand. */
  protected readonly rolls = computed(() => this.wandHeld() ? this.allRolls() : this.allRolls().filter(r => !r.firearm));

  protected readonly effect = computed(() => {
    const sp = this.spell();
    const n = this.game.n();
    if (sp.save) return { label: 'Save', value: `DC ${n.spellDc} ${abilityShort(sp.save)}` };
    if (sp.attack) return { label: 'Attack', value: `${sg(n.spellAttack)} to hit` };
    const r = this.allRolls().find(x => !x.firearm);
    return { label: 'Roll', value: r ? r.spec : '—' };
  });

  protected readonly extras = computed(() => {
    const sp = this.spell();
    const def = this.def();
    const out: { title: string; text: string }[] = [];
    if (sp.upcast) {
      const top = def.spellcasting.slots.length;
      out.push({ title: 'At higher levels', text: sp.upcast + (sp.level >= top ? ` You have no ${ordinal(sp.level + 1)}-level slots yet.` : ' Pick the slot in the cast bar.') });
    }
    if (sp.firearm && def.arcaneFirearm) {
      out.push({
        title: 'Arcane Firearm',
        text: this.wandHeld() ? `Cast through the wand: +${def.arcaneFirearm.die} on one damage roll of the spell.` : `Draw the wand to add +${def.arcaneFirearm.die} to one damage roll.`,
      });
    }
    if (sp.ritual && def.spellcasting.ritual && out.length < 2) out.push({ title: 'As a ritual', text: 'Takes 10 minutes longer and uses no slot. Not in combat.' });
    return out;
  });

  /** The row's badges in words, for screen readers. */
  protected badgeWords(x: SpellDef): string {
    const w = [x.level === 0 ? 'cantrip' : `level ${x.level}`];
    if (x.time === 'reaction') w.push('reaction'); else if (x.time === 'bonus') w.push('bonus action');
    if (this.s().conc?.spell === x.name) w.push('you are concentrating on it'); else if (x.conc) w.push('concentration');
    if (x.ritual && this.def().spellcasting.ritual) w.push('ritual');
    if (x.always) w.push('always prepared');
    if (!this.castableSet().has(x.name)) w.push(this.offTag(x));
    return ', ' + w.join(', ');
  }

  protected offTitle(x: SpellDef): string { const t = this.offTag(x); return t.charAt(0).toUpperCase() + t.slice(1); }

  /** Why a dimmed row is dimmed, as a word on the row (not only a lighter colour). */
  protected offTag(x: SpellDef): string {
    const s = this.s();
    if (x.level > 0 && this.def().spellcasting.kind === 'prepared' && !x.always && !s.prepared.includes(x.name)) return 'not prepared';
    if (x.level > 0 && !s.slots.slice(x.level - 1).some(n => n > 0) && !(x.ritual && this.def().spellcasting.ritual)) return 'no slot';
    return 'not now';
  }

  protected readonly canRitual = computed(() => !!this.spell().ritual && this.def().spellcasting.ritual);
  protected readonly canReady = computed(() => !!this.game.combat() && this.spell().time === 'action' && !this.ritual());

  protected readonly castTime = computed(() => {
    const sp = this.spell();
    const t = timeLabel(sp.time, sp.castSeconds);
    return this.readying() ? 'Action to ready' : this.ritual() ? `${t} + 10 min` : t;
  });

  private readonly castAction = computed<CastAction>(() => {
    const sp = this.spell();
    const slot = this.slot();
    const trigger = this.trigger().trim();
    return {
      type: 'cast', spell: sp.name,
      ...(slot ? { slot } : {}),
      ...(this.ritual() ? { ritual: true } : {}),
      ...(sp.targets === 'self-or-other' ? { target: this.target() } : {}),
      ...(this.readying() && this.canReady() ? { readied: { trigger: trigger || 'a trigger' } } : {}),
    };
  });

  protected readonly conflict = computed(() => bonusSpellConflict(this.s(), this.spell()));
  /** Why the engine would refuse this cast right now (dry run), if it would. */
  protected readonly blocked = computed(() => this.conflict() ?? refusal(this.def(), this.s(), this.castAction()));

  protected readonly cost = computed<CostPart[]>(() => {
    const sp = this.spell();
    const s = this.s();
    const def = this.def();
    const parts: CostPart[] = [{ t: '', b: this.castTime() }];
    const slot = this.slot();
    if (sp.level === 0) parts.push({ t: 'No slot' });
    else if (this.ritual()) parts.push({ t: 'Ritual: no slot' });
    else if (slot) { const left = s.slots[slot - 1]; parts.push({ t: `${ordinal(slot)}-level slot `, b: `${left} → ${left - 1}` }); }
    if (def.spellcasting.focusRequired && this.game.focusReady()) parts.push({ t: this.wandHeld() ? 'wand in hand' : 'focus in hand' });
    const c = s.conc;
    const long = sp.time === 'minute' || this.ritual();
    if (c && (sp.conc || long || this.readying())) parts.push({ t: c.spell === sp.name && !long ? `restarts ${c.spell}` : `ends ${c.spell}`, cls: 'cc' });
    if (sp.targets === 'self-or-other' && this.target() === 'self' && sp.selfInvisible) parts.push({ t: 'ends if you attack or cast' });
    return parts;
  });

  protected readonly rays = computed(() => {
    const d = this.done();
    const sp = this.spell();
    if (!d || d.spell !== sp.name || !d.rays) return null;
    const plain = this.allRolls().find(r => r.kind === 'damage' && !r.firearm);
    const wand = this.allRolls().find(r => r.kind === 'damage' && r.firearm);
    const f = this.def().arcaneFirearm;
    const damage = plain?.spec ?? '2d6';
    return {
      count: d.rays, damage,
      wand: this.wandHeld() && sp.firearm && f ? wand?.spec ?? `${damage}+${f.die}` : null,
      type: plain?.damageType ?? '',
    };
  });

  protected readonly doneTitle = computed(() => {
    const d = this.done();
    if (!d) return '';
    if (d.readied) return `Readied ${d.spell}.`;
    return d.slot ? `Cast at ${ordinal(d.slot)} level.` : d.ritual ? 'Cast as a ritual.' : `Cast ${d.spell}.`;
  });
  protected readonly doneDetail = computed(() => {
    const d = this.done();
    if (!d) return '';
    const bits: string[] = [];
    if (this.game.combat()) bits.push(d.readied ? 'Action used' : `${d.time} used`);
    bits.push(d.slot ? `slot ${d.from} → ${d.from - 1}` : 'no slot');
    if (d.readied) bits.push('release it with your reaction');
    return bits.join(' · ');
  });
  protected readonly canUndoCast = computed(() => this.game.canUndo() && this.game.undoLabel() === this.done()?.label);

  // ── Interaction ───────────────────────────────────────────────

  private readonly results = viewChild<ElementRef<HTMLElement>>('results');
  private readonly details = viewChild<ElementRef<HTMLElement>>('details');

  protected clearFilters(): void {
    this.query.set('');
    this.concOnly.set(false);
    this.ritualOnly.set(false);
    this.prepFilter.set(false);
    this.syncSelection();
    this.q()?.nativeElement.focus();
  }

  protected syncSelection(): void {
    const list = this.visible();
    if (list.length && !list.includes(this.spell())) this.select(list[0]);
    else this.revealSelected();
  }

  private revealSelected(): void {
    requestAnimationFrame(() => this.results()?.nativeElement
      .querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }));
  }

  protected readOnPhone(): void {
    if (typeof matchMedia !== 'function' || !matchMedia('(max-width: 540px)').matches) return;
    requestAnimationFrame(() => {
      const detail = this.details()?.nativeElement;
      detail?.focus({ preventScroll: true });
      detail?.scrollIntoView({ block: 'start' });
    });
  }

  protected select(x: SpellDef): void {
    if (x.name !== this.spell().name) {
      const detail = this.details()?.nativeElement;
      if (detail) detail.scrollTop = 0;
      this.done.set(null);
      this.offer.set(null);
      this.slotPick.set(null);
      this.ritual.set(false);
      this.readying.set(false);
      this.trigger.set('');
      this.target.set('self');
    }
    this.picked.set(x.name);
    this.revealSelected();
  }

  protected togglePrep(x: SpellDef): void {
    this.game.act({ type: 'togglePrepared', spell: x.name, ...(this.game.edit() ? { force: true } : {}) }, { quiet: this.game.edit() });
  }

  protected toggleReady(): void {
    const on = !this.readying();
    this.readying.set(on);
    if (on) setTimeout(() => this.trig()?.nativeElement.focus());
  }

  protected rollIt(r: RollDef): void {
    const sp = this.spell();
    const cannon = !!r.cannon;
    this.game.roll({
      label: `${sp.name} · ${r.label.toLowerCase()}`,
      ...(r.kind === 'attack' ? this.game.attackRoll(r.spec, sp.range === 'Touch') : { spec: r.spec }),
      then: res => {
        if (r.kind !== 'heal') return;
        if (cannon ? !!this.s().cannon : sp.targets === 'self-or-other') this.offer.set({ total: res.total, cannon, spell: sp.name });
      },
    });
  }

  protected applyOffer(): void {
    const o = this.offer();
    if (!o) return;
    const ok = o.cannon ? this.game.act({ type: 'healCannon', amount: o.total }) : this.game.heal(o.total, o.spell);
    if (ok) this.offer.set(null);
  }

  protected doCast(): void {
    const sp = this.spell();
    const readied = this.readying() && this.canReady();
    const trigger = this.trigger().trim();
    if (readied && !trigger) {
      this.game.toast('Name the trigger first, for example “when the goblin steps out”.', 'bad');
      this.trig()?.nativeElement.focus();
      return;
    }
    const slot = this.slot();
    const from = slot ? this.s().slots[slot - 1] : 0;
    const label = `${readied ? 'Ready' : 'Cast'} ${sp.name}`;
    const action: CastAction = { ...this.castAction(), ...(readied ? { readied: { trigger } } : {}) };
    if (!this.game.act(action, { label })) return;
    this.offer.set(null);
    this.done.set({
      spell: sp.name, label, slot, from, ritual: this.ritual(), readied, time: this.castTime(),
      rays: !readied && sp.rays ? sp.rays(slot || sp.level) : 0,
    });
  }

  protected undoCast(): void {
    if (this.canUndoCast()) this.game.undo();
    this.done.set(null);
  }

  protected finish(): void {
    this.done.set(null);
    this.readying.set(false);
    this.trigger.set('');
    if (this.game.combat()) this.game.go('play');
  }

  protected onKey(e: KeyboardEvent): void {
    if (this.game.screen() !== 'spells' || !this.game.settings().keys || e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || this.game.overlay()) return;
    e.preventDefault();
    this.q()?.nativeElement.focus();
  }

  protected onSearchKey(e: KeyboardEvent): void {
    const list = this.visible();
    if (e.key === 'Escape' && this.query()) { e.stopPropagation(); this.query.set(''); this.syncSelection(); return; }
    if (!list.length) return;
    const i = list.findIndex(x => x.name === this.spell().name);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = i < 0 ? 0 : (i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length;
      this.select(list[next]);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (i < 0) this.select(list[0]);
      (e.target as HTMLInputElement).blur();
      this.readOnPhone();
    }
  }
}
