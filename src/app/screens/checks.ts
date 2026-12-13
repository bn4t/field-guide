import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ABILITIES, Ability, Condition } from '../../engine/core';
import { RollContext, rollAdvice } from '../../engine/derive';
import { conditionName } from './play/format';
import { RollMode, RollResult } from '../../engine/dice';
import { Game } from '../game/game';
import { Icon, sg } from '../ui/ui';
import { abilityShort, cap, intVal } from './reference/util';

type Kind = 'check' | 'save';
type Rank = 'exp' | 'prof' | 'half' | '';

interface Check {
  key: string;
  /** Shown on the button. */
  name: string;
  /** Shown in the last-roll panel and the tray. */
  label: string;
  kind: Kind;
  ability: Ability;
  bonus: number;
  rank: Rank;
  title?: string;
  init?: boolean;
}

interface Group { title: string; mod: string; raw: Check | null; rows: Check[] }

interface Shown {
  id: number;
  check: Check;
  roll: number;
  d20: number | null;
  faces: number[];
  mode: RollMode;
  detail: string;
  /** More than the d20 was rolled (Bless): show the full detail. */
  extra: boolean;
  adds: { label: string; value: number }[];
  flash: boolean;
  flashLabel: string | null;
}

const MODE: Record<RollMode, string> = { normal: 'normal', advantage: 'advantage', disadvantage: 'disadvantage' };

@Component({
  selector: '[fg-checks]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'content' },
  template: `
    <div class="hd">
      <h2>Checks &amp; saves</h2>
      <div class="passives">
        <span class="tag" title="10 + Perception">Passive Perception {{ n().passivePerception }}</span>
        <span class="tag" title="10 + Investigation">Investigation {{ n().passiveInvestigation }}</span>
        <span class="tag" title="10 + Insight">Insight {{ n().passiveInsight }}</span>
      </div>
    </div>
    <div class="cgrid">
      <div class="cmain">
        @if (banner(); as b) {
          <div class="notice ck-banner">
            <fg-icon name="warn" s />
            <span>@for (t of b.lines; track $index) { <span class="ln">{{ t }}</span> }</span>
            @if (b.mode !== 'normal' && game.rollMode() !== b.mode) {
              <button class="btn x" type="button" (click)="game.rollMode.set(b.mode)">Next check with {{ b.mode }}</button>
            }
          </div>
        }
        <div class="ck-find">
          <input type="search" class="inp" placeholder="Find a skill, save or tool…" aria-label="Find a skill, save or tool" #find (input)="query.set(find.value)" [value]="query()">
          <button [hidden]="query().trim()" class="link" type="button" (click)="skills.scrollIntoView({block: 'start'})">Skills ↓</button>
        </div>
        @if (query().trim()) {
          <div class="ck-matches">
            @for (c of matches(); track c.key) {
              <button type="button" class="sk" (click)="roll(c)"><span class="n">{{ c.label }}</span><span class="v">{{sg(c.bonus)}}</span></button>
            } @empty { <p class="hint">No matching checks. Try an ability or skill name.</p> }
          </div>
        }
        <div [hidden]="query().trim()" class="sl" style="margin-bottom:-6px">Saving throws<span>● proficient · ◆ expertise@if (n().half) { · ½ half proficiency }</span></div>
        @if (against().length) {
          <div class="ck-vs" role="group" aria-label="What the save is against">
            <span class="muted">This save is against</span>
            @for (v of against(); track v.key) {
              <button class="chk ok" type="button" [attr.aria-pressed]="vs() === v.key" [title]="v.title" (click)="vs.set(vs() === v.key ? null : v.key)"><i>@if (vs() === v.key) {<fg-icon name="check" s />}</i>{{ v.label }}</button>
            }
          </div>
        }
        <div [hidden]="query().trim()" class="saves">
          @for (c of saves(); track c.key) {
            <button class="sv" type="button" [class.prof]="c.rank === 'prof'" [class.on]="cur()?.check?.key === c.key" [attr.aria-label]="c.label + ' ' + sg(c.bonus)" [title]="saveMark(c)?.why ?? c.label" (click)="roll(c)">
              <small>{{ abilityShort(c.ability) }}@if (c.rank === 'prof') {<i></i>}</small>
              <b>{{ sg(c.bonus) }}@if (saveMark(c); as m) {<em class="svm" [class.bad]="m.cls === 'fail'" [class.good]="m.cls === 'adv'">{{ m.text }}</em>}</b>
            </button>
          }
        </div>
        <div [hidden]="query().trim()" class="sl" style="margin-bottom:-6px">Ability checks<span>When no skill applies@if (n().half) { · Includes Jack of All Trades }</span></div>
        <div [hidden]="query().trim()" class="saves plain6">
          @for (c of plain(); track c.key) {
            <button class="sv" type="button" [class.on]="cur()?.check?.key === c.key" [attr.aria-label]="c.label + ' ' + sg(c.bonus)" [title]="c.title ?? c.label" (click)="roll(c)">
              <small>{{ abilityShort(c.ability) }} check</small>
              <b>{{ sg(c.bonus) }}</b>
            </button>
          }
        </div>
        @if (def().saveNotes.length) {
          <div class="ck-notes">@for (t of def().saveNotes; track $index) { <p class="hint">{{ t }}</p> }</div>
        }
        <div #skills [hidden]="query().trim()" class="skills">
          @for (col of columns(); track $index) {
            <div class="skcol">
              @for (g of col; track g.title) {
                <div class="skg">{{ g.title }}<span>{{ g.mod }}</span></div>
                @for (c of g.rows; track c.key) {
                  <button class="sk" type="button" [class.prof]="c.rank === 'prof'" [class.exp]="c.rank === 'exp'" [class.half]="c.rank === 'half'" [class.on]="cur()?.check?.key === c.key" [title]="c.title ?? c.label" (click)="roll(c)">
                    <span class="p" aria-hidden="true">{{ c.rank === 'exp' ? '◆' : c.rank === 'half' ? '½' : c.rank === 'prof' ? '●' : '' }}</span><span class="n">{{ c.name }}@if (c.rank) {<span class="sr">{{ c.rank === 'exp' ? ', expertise' : c.rank === 'half' ? ', Jack of All Trades' : ', proficient' }}</span>}</span><span class="v">{{ sg(c.bonus) }}</span>
                  </button>
                }
              }
            </div>
          }
        </div>
      </div>

      <aside class="lastroll" aria-label="Last check" aria-live="polite">
        @if (cur(); as c) {
          <div class="lr-l">{{ c.check.kind === 'save' ? 'Last save' : 'Last check' }}<span>{{ modeName(c.mode) }}</span></div>
          <div>
            <div class="lr-t">{{ c.check.label }}</div>
            @for (t of [total()]; track t) { <div class="lr-n num pop">{{ t }}</div> }
            <div class="lr-b">{{ breakdown() }}</div>
          </div>

          @if (advice(); as a) {
            @if (a.autoFail.length) {
              <div class="ck-adv bad"><fg-icon name="warn" s /><span><b>{{ c.check.kind === 'save' ? 'Automatic failure.' : 'May fail automatically.' }}</b> {{ cap(a.autoFail.join('; ')) }}.</span></div>
            }
            @if (a.mode !== 'normal') {
              <div class="ck-adv"><fg-icon name="warn" s />
                <span><b>{{ cap(a.mode) }}</b> from {{ (a.mode === 'advantage' ? a.advantage : a.disadvantage).join(', ') }}.</span>
                @if (c.mode !== a.mode) { <button class="btn" type="button" (click)="roll(c.check, a.mode, true)">Reroll with {{ a.mode }}</button> }
              </div>
            } @else if (a.advantage.length && a.disadvantage.length) {
              <div class="ck-adv"><fg-icon name="info" s /><span>Advantage ({{ a.advantage.join(', ') }}) and disadvantage ({{ a.disadvantage.join(', ') }}) cancel out.</span></div>
            }
          }

          @if (flash(); as f) {
            @if (c.flash) {
              <div class="flash used"><span><b>Flash of Genius added.</b> Reaction spent, {{ f.left }} left.</span>
                @if (canUndoFlash()) { <div><button class="btn ghost" type="button" (click)="undoFlash()"><fg-icon name="undo" s />Undo</button></div> }
              </div>
            } @else if (!advice()?.autoFail?.length || c.check.kind === 'check') {
              @if (f.left > 0 && f.reaction) {
                <div class="flash"><span><b>Flash of Genius</b> makes it <b>{{ total() + f.bonus }}</b>. Uses your reaction · {{ f.left }} left.</span>
                  <div><button class="btn" type="button" (click)="applyFlash()"><fg-icon name="sparkle" s />Add {{ sg(f.bonus) }}</button></div>
                </div>
              } @else {
                <div class="flash used"><span>Flash of Genius: {{ f.left > 0 ? 'no reaction left right now.' : 'no uses left until a long rest.' }}</span></div>
              }
            }
          }

          @if (c.check.init && game.combat(); as cb) {
            @if (cb.initiative !== total()) {
              <div class="row-btns"><button class="btn pri" type="button" (click)="setInit()">Use as initiative ({{ total() }})</button></div>
            }
          }

          <div>
            <div class="isl">Ally’s bonus die<span class="ck-sub">Guidance, Inspiration</span></div>
            <div class="bonus">
              @for (d of [4, 6, 8]; track d) { <button class="btn" type="button" (click)="addDie(d)">+d{{ d }}</button> }
              <button class="btn" type="button" [attr.aria-pressed]="nOpen()" (click)="nOpen.set(!nOpen())">+n</button>
            </div>
            @if (nOpen()) {
              <form class="inline-form ck-n" (submit)="$event.preventDefault(); addN()">
                <input id="fg-ck-n" class="inp num" type="number" step="1" placeholder="+2" aria-label="Flat bonus to add" [value]="nText()" (input)="nText.set($any($event.target).value)">
                <button class="btn" type="submit">Add</button>
              </form>
            }
          </div>
          <div class="row-btns"><button class="btn" type="button" (click)="roll(c.check)"><fg-icon name="dice" s />Roll again</button><span class="muted ck-tell">Tell the DM the total.</span></div>
        } @else {
          <div class="lr-l">Last check<span>{{ modeName(game.rollMode()) }} next</span></div>
          <p class="hint">Click a save, a skill, a tool or an ability name to roll it. Adv and Dis in the dice tray apply to the next roll.</p>
          @if (flash(); as f) {
            <div class="flash">
              <span><b>Flash of Genius</b> adds {{ sg(f.bonus) }} to your check or save, or a creature’s you can see within {{ f.range }} ft. {{ f.left }} left.</span>
              <form class="inline-form" (submit)="$event.preventDefault(); allyFlash()">
                <input class="inp ck-ally" type="text" list="fg-party" placeholder="Ally and roll" aria-label="Whose check or save" [value]="ally()" (input)="ally.set($any($event.target).value)">
                <button class="btn" type="submit" [disabled]="f.left < 1 || !f.reaction"><fg-icon name="sparkle" s />Add {{ sg(f.bonus) }}</button>
              </form>
            </div>
          }
        }
        @if (hist().length) {
          <div class="lr-hist">@for (h of hist(); track h.id) { <div><span>{{ h.label }}</span><b>{{ h.total }}</b></div> }</div>
        }
      </aside>
    </div>
  `,
})
export class ChecksScreen {
  protected readonly game = inject(Game);
  protected readonly def = this.game.def;
  protected readonly n = this.game.n;
  protected readonly sg = sg;
  protected readonly cap = cap;
  protected readonly abilityShort = abilityShort;

  protected readonly query = signal('');
  protected readonly matches = computed(() => {
    const q = this.query().trim().toLowerCase();
    const checks = [...this.saves(), ...this.plain(), ...this.columns().flat().flatMap(group => group.rows)];
    return checks.filter(c => {
      const ability = ABILITIES.find(a => a.id === c.ability)?.name;
      const title = [c.name, c.label, ability, c.ability, c.kind].join(' ').toLowerCase();
      return q.split(/\s+/).every(word => title.includes(word));
    });
  });
  protected readonly cur = signal<Shown | null>(null);
  protected readonly hist = signal<{ id: number; label: string; total: number }[]>([]);
  protected readonly nOpen = signal(false);
  protected readonly nText = signal('');
  protected readonly ally = signal('');
  /** What the next save is against, for traits like Gnome Cunning (magic) and Fey Ancestry (charmed). */
  protected readonly vs = signal<'magic' | Condition | null>(null);
  private seq = 1;

  protected readonly against = computed(() => (this.def().saveAdvantages ?? []).map(a => ({
    key: a.vs, label: a.vs === 'magic' ? 'magic' : `being ${conditionName(a.vs).toLowerCase()}`,
    title: `${a.source}: advantage${a.abilities ? ` on ${a.abilities.map(abilityShort).join(', ')} saves` : ''} against ${a.vs === 'magic' ? 'spells and other magic' : `being ${conditionName(a.vs).toLowerCase()}`}`,
  })).filter((v, i, all) => all.findIndex(x => x.key === v.key) === i));

  private ctx(): RollContext {
    const v = this.vs();
    return { def: this.def(), ...(v === 'magic' ? { vsMagic: true } : v ? { vs: v } : {}) };
  }

  protected readonly saves = computed<Check[]>(() => {
    const n = this.n();
    const def = this.def();
    return ABILITIES.map(a => ({
      key: `save:${a.id}`, name: a.short, label: `${a.short} save`, kind: 'save', ability: a.id,
      bonus: n.saves[a.id], rank: def.saveProf.includes(a.id) ? 'prof' : '',
    }));
  });

  private readonly groups = computed(() => {
    const n = this.n();
    const def = this.def();
    const half = n.half;
    const byAbility = new Map<Ability, Group>(ABILITIES.map(a => {
      const raw: Check = {
        key: `ability:${a.id}`, name: a.name, label: `${a.name} check`, kind: 'check', ability: a.id,
        bonus: n.checks[a.id], rank: half ? 'half' : '',
        title: `Plain ${a.name} check, no skill${half ? ` (Jack of All Trades ${sg(half)} included)` : ''}`,
      };
      const rows: Check[] = n.skills.filter(s => s.ability === a.id).map(s => ({
        key: `skill:${s.name}`, name: s.name, label: s.name, kind: 'check', ability: s.ability, bonus: s.bonus,
        rank: s.rank === 2 ? 'exp' : s.rank === 1 ? 'prof' : half ? 'half' : '',
        title: s.rank === 2 ? `${s.name}: expertise` : s.rank === 1 ? `${s.name}: proficient` : half ? `${s.name}: Jack of All Trades ${sg(half)}` : s.name,
      }));
      if (a.id === 'dex') rows.push({ key: 'init', name: 'Initiative', label: 'Initiative', kind: 'check', ability: 'dex', bonus: n.initiative, rank: half ? 'half' : '', init: true, title: 'Initiative: a Dexterity check' });
      return [a.id, { title: a.name, mod: sg(n.mods[a.id]), raw, rows }];
    }));
    const tools = n.tools.map<Check>(t => ({
      key: `tool:${t.id}`, name: t.name, label: t.name, kind: 'check', ability: t.ability, bonus: t.bonus,
      rank: t.expertise ? 'exp' : 'prof', title: `${t.name} (${abilityShort(t.ability)})${t.note ? ` · ${t.note}` : ''}`,
    }));
    const allExp = tools.length > 0 && tools.every(t => t.rank === 'exp');
    const toolGroup: Group | null = tools.length ? { title: allExp ? 'Tools · expertise' : 'Tools', mod: allExp ? '×2' : '', raw: null, rows: tools } : null;
    const extra: Group | null = def.extraChecks.length ? {
      title: 'Other checks', mod: '', raw: null,
      rows: def.extraChecks.map((x, i) => {
        const short = x.label.replace(/\s*\(.*\)\s*$/, '');
        return {
          key: `extra:${i}`, name: short, label: short, kind: 'check', ability: x.ability, bonus: n.mods[x.ability] + x.bonus,
          rank: x.bonus >= 2 * n.prof ? 'exp' : 'prof', title: `${x.label}. ${x.note}`,
        } satisfies Check;
      }),
    } : null;
    return { byAbility, toolGroup, extra };
  });

  /** The six plain ability checks, as targets of their own next to the saves. */
  protected readonly plain = computed(() => ABILITIES.map(a => this.groups().byAbility.get(a.id)!.raw!));

  protected readonly columns = computed<Group[][]>(() => {
    const { byAbility, toolGroup, extra } = this.groups();
    const g = (a: Ability) => byAbility.get(a)!;
    const right = [g('dex'), g('cha')];
    if (toolGroup) right.push(toolGroup);
    if (extra) right.push(extra);
    // Abilities without skills (Constitution) have their plain check in the row above; no empty group here.
    return [[g('int'), g('wis'), g('str'), g('con')].filter(x => x.rows.length), right];
  });

  /** Marks on save buttons from the character's own state (engine rollAdvice). */
  private readonly saveAdvice = computed(() => {
    const s = this.game.state();
    const ctx = this.ctx();
    return Object.fromEntries(ABILITIES.map(a => [a.id, rollAdvice(s, 'save', a.id, ctx)])) as Record<Ability, ReturnType<typeof rollAdvice>>;
  });
  protected saveMark(c: Check): { text: string; cls: 'fail' | 'adv' | 'dis'; why: string } | null {
    const a = this.saveAdvice()[c.ability];
    if (a.autoFail.length) return { text: 'fail', cls: 'fail', why: `${c.label}: ${a.autoFail.join('; ')}` };
    if (a.mode === 'disadvantage') return { text: 'dis', cls: 'dis', why: `${c.label} with disadvantage: ${a.disadvantage.join(', ')}` };
    if (a.mode === 'advantage') return { text: 'adv', cls: 'adv', why: `${c.label} with advantage: ${a.advantage.join(', ')}` };
    return null;
  }

  protected readonly banner = computed(() => {
    const s = this.game.state();
    const chk = rollAdvice(s, 'check');
    const lines: string[] = [];
    if (chk.disadvantage.length && chk.mode === 'disadvantage') lines.push(`Ability checks have disadvantage: ${chk.disadvantage.join(', ')}.`);
    for (const f of chk.autoFail) lines.push(`${cap(f)}.`);
    const reasons = new Map<string, Ability[]>();
    for (const a of ABILITIES) {
      const adv = this.saveAdvice()[a.id];
      const add = (k: string) => reasons.set(k, [...(reasons.get(k) ?? []), a.id]);
      for (const f of adv.autoFail) add(`fail|${f}`);
      if (adv.mode === 'disadvantage') for (const d of adv.disadvantage) add(`dis|${d}`);
    }
    for (const [k, list] of reasons) {
      const [kind, why] = k.split('|');
      if (kind === 'fail') { lines.push(`${cap(why)}.`); continue; }
      const who = list.length === 6 ? 'All saves have' : `${list.map(abilityShort).join(' and ')} saves have`;
      lines.push(`${who} disadvantage: ${why}.`);
    }
    return lines.length ? { lines, mode: chk.mode } : null;
  });

  protected readonly advice = computed(() => {
    const c = this.cur();
    return c ? rollAdvice(this.game.state(), c.check.init ? 'initiative' : c.check.kind, c.check.ability, this.ctx()) : null;
  });

  protected readonly flash = computed(() => {
    const def = this.def();
    const f = def.flashOfGenius;
    if (!f) return null;
    const t = this.game.turn();
    return {
      bonus: f.bonus, range: f.rangeFt,
      left: this.game.state().resources[f.resource] ?? 0,
      reaction: !this.game.incapacitated() && (t ? t.reaction : true),
    };
  });

  protected readonly total = computed(() => {
    const c = this.cur();
    if (!c) return 0;
    return c.roll + (c.flash ? this.def().flashOfGenius?.bonus ?? 0 : 0) + c.adds.reduce((n, a) => n + a.value, 0);
  });

  protected readonly breakdown = computed(() => {
    const c = this.cur();
    if (!c) return '';
    const b = c.check.bonus;
    const die = c.d20 !== null && !c.extra
      ? `d20 ${c.mode !== 'normal' && c.faces.length > 1 ? `${c.faces.join('/')}→${c.d20}` : c.d20} ${b < 0 ? '−' : '+'} ${Math.abs(b)}`
      : c.detail;
    const parts = [die];
    if (c.flash) parts.push(`+ ${this.def().flashOfGenius?.bonus ?? 0} Flash`);
    for (const a of c.adds) parts.push(`${a.value < 0 ? '−' : '+'} ${Math.abs(a.value)}${a.label ? ` ${a.label}` : ''}`);
    return parts.join(' ');
  });

  protected readonly canUndoFlash = computed(() => {
    const c = this.cur();
    return !!c?.flashLabel && this.game.canUndo() && this.game.undoLabel() === c.flashLabel;
  });

  protected modeName(m: RollMode): string { return MODE[m]; }

  // ── Rolling ───────────────────────────────────────────────────

  protected roll(check: Check, mode?: RollMode, replace = false): void {
    // Advantage or disadvantage from your own state applies when the tray is on Normal; effect dice (Bless) are added.
    const adv = rollAdvice(this.game.state(), check.init ? 'initiative' : check.kind, check.ability, check.kind === 'save' ? this.ctx() : {});
    const auto = !mode && this.game.rollMode() === 'normal' && adv.mode !== 'normal' && !adv.autoFail.length ? adv.mode : undefined;
    const label = check.kind === 'save' && this.vs() ? `${check.label} vs ${this.vs() === 'magic' ? 'magic' : conditionName(this.vs()!).toLowerCase()}` : check.label;
    this.game.roll({
      label, spec: this.game.d20Spec(check.bonus, adv), ...(mode ?? auto ? { mode: mode ?? auto } : {}),
      then: r => this.show(check, r, replace),
    });
  }

  private show(check: Check, r: RollResult, replace: boolean): void {
    const prev = this.cur();
    if (prev && !replace) this.hist.update(h => [{ id: prev.id, label: prev.check.label, total: this.total() }, ...h].slice(0, 5));
    const d20 = r.dice.find(d => d.sides === 20);
    this.cur.set({
      id: this.seq++, check, roll: r.total, d20: r.d20, faces: d20?.rolls ?? [], mode: r.mode, detail: r.detail, extra: r.dice.length > 1,
      adds: [], flash: false, flashLabel: null,
    });
    this.nOpen.set(false);
  }

  protected applyFlash(): void {
    const c = this.cur();
    if (!c) return;
    const label = `Flash of Genius on ${c.check.label}`;
    if (this.game.act({ type: 'flashOfGenius', target: `${this.def().short}’s ${c.check.label}` }, { label })) {
      this.cur.update(x => (x && x.id === c.id ? { ...x, flash: true, flashLabel: label } : x));
    }
  }

  protected undoFlash(): void {
    const c = this.cur();
    if (!c || !this.canUndoFlash()) return;
    this.game.undo();
    this.cur.set({ ...c, flash: false, flashLabel: null });
  }

  protected allyFlash(): void {
    const who = this.ally().trim();
    if (this.game.act({ type: 'flashOfGenius', target: who || 'an ally’s check or save' })) this.ally.set('');
  }

  protected addDie(sides: number): void {
    const c = this.cur();
    if (!c) return;
    this.game.roll({
      label: `${c.check.label} · ally’s d${sides}`, spec: `1d${sides}`, mode: 'normal',
      then: r => this.cur.update(x => (x && x.id === c.id ? { ...x, adds: [...x.adds, { label: `d${sides}`, value: r.total }] } : x)),
    });
  }

  protected addN(): void {
    const c = this.cur();
    const el = typeof document !== 'undefined' ? document.getElementById('fg-ck-n') as HTMLInputElement | null : null;
    const v = el ? intVal({ target: el } as unknown as Event) : null;
    if (!c || v === null || v === 0 || Math.abs(v) > 99) { this.game.toast('Enter a whole number to add, like 2 or −1.', 'bad'); return; }
    const add = () => this.cur.update(x => (x && x.id === c.id ? { ...x, adds: [...x.adds, { label: '', value: v }] } : x));
    // Physical dice would ask for faces of a flat number: just add it.
    if (this.game.settings().physical) add();
    else this.game.roll({ label: `${c.check.label} · bonus`, spec: String(v), mode: 'normal', then: add });
    this.nText.set('');
    this.nOpen.set(false);
  }

  protected setInit(): void {
    this.game.act({ type: 'setInitiative', value: this.total() });
  }
}
