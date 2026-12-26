/**
 * Command registry for the ⌘K palette and the HUD's quick input.
 *
 * Pure apart from each command's `run` callback: commands are built from the
 * definition, state and settings, and every "can I do this now?" answer
 * (and most preview text) comes from a dry run of the engine on a copy of
 * the state, so the palette never decides a rule on its own.
 */
import { ABILITIES, Ability, CONDITIONS, EXHAUSTION, HOUR, MINUTE, bonus, formatClock, formatDuration, formatRemaining, ordinal, parseDuration, signed } from '../../engine/core';
import { CastTime, CharacterDef, SpellDef, UseTime } from '../../engine/defs';
import {
  Numbers, RollKind, TurnLeft, ac, attackBonus, castable, damageSpec, focusReady, handItem, handItems, lowestSlot, nums, rollAdvice, rollExtras, turnLeft,
} from '../../engine/derive';
import { Action, GameEvent, Hand, apply, applyAll } from '../../engine/engine';
import { RollMode, RollResult, average, combineModes, isD20Spec, parseSpec } from '../../engine/dice';
import { CharacterState } from '../../engine/state';
import { Journal, Session } from '../../engine/journal';
import type { Game, Overlay, RollRequest, Screen, Settings } from './game';
import { SCREENS } from './game';
import { copyText, recapText } from '../power/recap';

export type Group = 'Wiki' | 'Quick' | 'Recent' | 'Spells' | 'Attacks' | 'Actions' | 'Rolls' | 'Satchel' | 'Rest & time' | 'Conditions' | 'Go to' | 'Settings' | 'Session';
export type Row = [label: string, text: string];

/** What a command may call. `Game` satisfies it; tests pass a fake. */
export interface CommandHost {
  act(action: Action, opts?: { label?: string; quiet?: boolean }): boolean;
  roll(req: RollRequest): unknown;
  toggleToken(kind: 'action' | 'bonus' | 'reaction'): void;
  logNote(text: string): void;
  moveOn: Game['moveOn'];
  rollDeathSave(): void;
  rollConcSave(): void;
  open(o: Overlay): void;
  go(s: Screen): void;
  setSettings(p: Partial<Settings>): void;
  toggleEdit(): void;
  toggleHud(): void;
  selectSession(n: number): void;
  undo(): void;
  redo(): void;
  exportToFile(): Promise<void>;
  importFromFile(): Promise<void>;
  toast(text: string, tone?: 'info' | 'bad' | 'good', undo?: boolean, ms?: number): void;
  readonly rollMode: { set(mode: RollMode): void };
  readonly native?: { store: { reveal(): void } } | null;
}

export interface Command {
  /** Stable id, used for recent-use ranking. */
  id: string;
  group: Group;
  icon: string;
  title: string;
  /** Short line next to the title in the list. */
  detail: string;
  /** Small heading above the preview title. */
  eyebrow: string;
  /** Preview rows: [label, plain text]. */
  rows: Row[];
  /** Label of the preview's go button. */
  go: string;
  run: (g: CommandHost) => void;
  /** Why it can't run right now (shown dimmed with this reason). */
  disabled?: string;
  keywords: string;
  /** Navigates or opens an overlay, so it needs the main window. */
  main?: boolean;
  /** Ranking nudge: negative for secondary variants (derived rolls, rituals) so the primary command wins ties. */
  bias?: number;
}

export interface CommandContext {
  def: CharacterDef;
  state: CharacterState;
  settings: Settings;
  edit: boolean;
  session: Session | null;
  rollMode: RollMode;
  hudOpen: boolean;
  /** Running in the desktop app (HUD window and data folder exist). */
  desktop: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  undoLabel?: string | null;
  journal?: Journal;
  savedSessions?: ReturnType<Game['savedSessions']>;
}

/** Snapshot the Game's signals into a context (call inside a computed to track them). */
export function contextOf(g: Game): CommandContext {
  return {
    def: g.def(), state: g.state(), settings: g.settings(), edit: g.edit(), session: g.session(), rollMode: g.rollMode(),
    hudOpen: g.hudOpen(), desktop: !!g.native, canUndo: g.canUndo(), canRedo: g.canRedo(), undoLabel: g.undoLabel(), journal: g.journal(), savedSessions: g.savedSessions(),
  };
}

// ── Internals ─────────────────────────────────────────────────────

interface X extends CommandContext { n: Numbers; turn: TurnLeft | null }

interface Dry { ok: boolean; error?: string; code?: string; events: GameEvent[]; notice?: string; state: CharacterState }

/** Run an action against a copy of the state: the engine's answer, nothing applied. */
function dry(x: X, a: Action): Dry {
  try {
    const r = apply(x.def, x.state, a);
    return r.ok
      ? { ok: true, events: r.events, state: r.state, ...(r.notice ? { notice: r.notice } : {}) }
      : { ok: false, error: r.error ?? 'That isn’t possible right now.', ...(r.code ? { code: r.code } : {}), events: [], state: x.state };
  } catch {
    return { ok: false, error: 'That isn’t possible right now.', events: [], state: x.state };
  }
}

/** Dry run of several actions in a row (a swap is a stow and a draw). */
function drySeq(x: X, actions: Action[]): Dry {
  try {
    const r = applyAll(x.def, x.state, actions);
    return r.ok ? { ok: true, events: r.events, state: r.state } : { ok: false, error: r.error ?? 'That isn’t possible right now.', events: [], state: x.state };
  } catch {
    return { ok: false, error: 'That isn’t possible right now.', events: [], state: x.state };
  }
}

/** Lower-case a roll label's first letter for use mid-title, unless it starts with a name ("Cannon repair"). */
function midTitle(label: string, def: CharacterDef): string {
  const first = label.split(/[\s’']/)[0];
  const names = [def.cannon?.name, def.short, ...def.name.split(/\s+/)].filter(Boolean);
  return names.includes(first) ? label : label[0].toLowerCase() + label.slice(1);
}

/** Side effects of a dry run: every event other than the command's own log line. */
function also(d: Dry, mainKind: GameEvent['kind'] | null, max = 3): Row[] {
  if (!d.ok) return [];
  let skipped = false;
  const out: Row[] = [];
  for (const e of d.events) {
    if (!skipped && (mainKind === null || e.kind === mainKind)) { skipped = true; continue; }
    out.push(['Also', e.preview ?? e.text]);
  }
  return out.slice(0, max);
}

const reason = (d: Dry): string | undefined => d.ok ? undefined : d.error;
const cap = (t: string) => t ? t[0].toUpperCase() + t.slice(1) : t;
const abilityName = (a: Ability) => ABILITIES.find(x => x.id === a)?.name ?? a;
const abilityShort = (a: Ability) => ABILITIES.find(x => x.id === a)?.short ?? a.toUpperCase();
const d20 = (b: number) => `1d20${bonus(b)}`;
const d20Text = (b: number) => `d20 ${b < 0 ? '−' : '+'} ${Math.abs(b)}`;

function timeLabel(t: CastTime | UseTime, seconds?: number): string {
  switch (t) {
    case 'action': return 'Action';
    case 'bonus': return 'Bonus action';
    case 'reaction': return 'Reaction';
    case 'free': return 'Free';
    case 'minute': return formatDuration(seconds ?? MINUTE);
  }
}

/** "Bonus action (available)" during combat, "Bonus action" otherwise. */
function cost(x: X, t: CastTime | UseTime, seconds?: number): string {
  const base = timeLabel(t, seconds);
  const c = x.state.combat;
  if (!c || !x.turn || (t !== 'action' && t !== 'bonus' && t !== 'reaction')) return base;
  if (c[t]) return `${base} (used${t === 'reaction' ? ' this round' : ' this turn'})`;
  return `${base} (available)`;
}

function mk(c: Pick<Command, 'id' | 'group' | 'icon' | 'title' | 'run'> & Partial<Command>): Command {
  return { detail: '', eyebrow: c.group, rows: [], go: 'Run', keywords: '', ...c };
}

/** Mode for a d20 roll: what the tray asks for plus what the character's own state imposes (PHB p. 173). */
function rollMode(x: X, kind: RollKind | null, ability?: Ability): { mode: RollMode; rows: Row[]; extra: string } {
  const advice = kind ? rollAdvice(x.state, kind, ability) : null;
  const adv = [...(advice?.advantage ?? []), ...(x.rollMode === 'advantage' ? ['set in the tray'] : [])];
  const dis = [...(advice?.disadvantage ?? []), ...(x.rollMode === 'disadvantage' ? ['set in the tray'] : [])];
  const mode = combineModes(adv.length > 0, dis.length > 0);
  let text: string;
  if (adv.length && dis.length) text = `Normal: advantage (${adv.join(', ')}) and disadvantage (${dis.join(', ')}) cancel`;
  else if (adv.length) text = `Advantage: ${adv.join(', ')}`;
  else if (dis.length) text = `Disadvantage: ${dis.join(', ')}`;
  else text = 'Normal. Type adv or dis first to change it';
  const rows: Row[] = [['Mode', text]];
  for (const f of advice?.autoFail ?? []) rows.push(['Careful', cap(f)]);
  for (const b of advice?.bonuses ?? []) rows.push([b.label, b.add]);
  return { mode, rows, extra: rollExtras(advice) };
}

interface RollSpec {
  id: string;
  title: string;
  label: string;
  spec: string;
  eyebrow: string;
  rows?: Row[];
  /** d20 roll kind for condition advice; null = no advice (tray mode only). */
  kind?: RollKind | null;
  ability?: Ability;
  keywords?: string;
  detail?: string;
  crit?: boolean;
  after?: (g: CommandHost, r: RollResult) => void;
  disabled?: string;
  icon?: string;
  bias?: number;
}

function rollCmd(x: X, r: RollSpec): Command {
  const isD20 = isD20Spec(r.spec);
  const rows: Row[] = [...(r.rows ?? [])];
  let mode: RollMode = 'normal';
  let spec = r.spec;
  if (isD20) {
    const m = rollMode(x, r.kind ?? null, r.ability);
    mode = m.mode;
    spec += m.extra;
    rows.push(...m.rows);
  } else {
    const avg = average(r.spec);
    rows.unshift(['Dice', r.spec.replace(/\+/g, ' + ').replace(/-/g, ' − ')]);
    if (avg !== null) rows.push(['Average', String(Math.floor(avg * (r.crit ? 2 : 1) - (r.crit ? (parseSpec(r.spec)?.modifier ?? 0) : 0)))]);
  }
  const resetTray = isD20 && x.rollMode !== 'normal';
  const after = r.after;
  const detail = spec !== r.spec || spec === '1d20' ? spec.replace(/^1d20/, 'd20')
    : isD20 ? d20Text(parseSpec(spec)?.modifier ?? 0) : spec;
  return mk({
    id: r.id, group: 'Rolls', icon: r.icon ?? 'dice', title: r.title, eyebrow: r.eyebrow, rows, go: 'Roll',
    detail: r.detail ?? detail,
    keywords: `roll ${r.keywords ?? ''}`, disabled: r.disabled, ...(r.bias ? { bias: r.bias } : {}),
    run: g => {
      // Non-d20 rolls pass 'normal' explicitly so they don't use up the tray's next-roll mode.
      g.roll({ label: r.label, spec, mode, ...(r.crit ? { crit: true } : {}), ...(after ? { then: res => after(g, res) } : {}) });
      if (resetTray) g.rollMode.set('normal');
    },
  });
}

// ── Spells ────────────────────────────────────────────────────────

function spellEyebrow(sp: SpellDef): string {
  const bits = [sp.level === 0 ? `Cantrip · ${sp.school.toLowerCase()}` : `Spell · ${ordinal(sp.level)} level · ${sp.school.toLowerCase()}`];
  if (sp.conc) bits.push('concentration');
  if (sp.ritual) bits.push('ritual');
  return bits.join(' · ');
}

function spellKeywords(sp: SpellDef): string {
  return ['spell cast', sp.school, sp.conc ? 'concentration conc' : '', sp.ritual ? 'ritual' : '', sp.save ? `${sp.save} save` : '',
    sp.attack ? 'attack' : '', sp.level === 0 ? 'cantrip' : `level ${sp.level}`, sp.time].join(' ');
}

function spells(x: X): Command[] {
  const { def, state: s } = x;
  const known = new Set(castable(def, s).map(sp => sp.name));
  const out: Command[] = [];
  for (const sp of def.spells) {
    const slot = sp.level > 0 ? lowestSlot(s, sp.level) : null;
    const variants: { suffix: string; target?: 'self' | 'other' }[] = sp.conc && sp.targets === 'self-or-other'
      ? [{ suffix: ' on yourself', target: 'self' }, { suffix: ' on an ally', target: 'other' }]
      : [{ suffix: '' }];
    for (const v of variants) {
      const action: Action = { type: 'cast', spell: sp.name, ...(slot ? { slot } : {}), ...(v.target ? { target: v.target } : {}) };
      const d = dry(x, action);
      const rows: Row[] = [['Effect', sp.summary], ['Range', `${sp.range} · ${sp.duration}`]];
      if (sp.trigger) rows.push(['When', cap(sp.trigger)]);
      const costs = [cost(x, sp.time, sp.castSeconds)];
      if (slot) costs.push(`${ordinal(slot)} slot ${s.slots[slot - 1]} → ${s.slots[slot - 1] - 1}`);
      rows.push(['Costs', costs.join(' · ')]);
      const rl = sp.rolls?.(slot ?? sp.level) ?? [];
      if (rl.length) rows.push(['Rolls', rl.map(r => `${r.label} ${r.spec}`).join(' · ')]);
      if (!known.has(sp.name)) rows.push(['Prepared', 'No']);
      rows.push(...also(d, 'cast'));
      out.push(mk({
        id: `cast:${sp.id}${v.target ? `:${v.target}` : ''}`, group: 'Spells', icon: sp.acBonus ? 'shield' : sp.level === 0 ? 'wand' : 'sparkle',
        title: `Cast ${sp.name}${v.suffix}`,
        detail: `${timeLabel(sp.time, sp.castSeconds)} · ${sp.level === 0 ? 'cantrip' : slot ? `${ordinal(slot)} slot` : `${ordinal(sp.level)}-level slot`}`,
        eyebrow: spellEyebrow(sp), rows, go: `Cast ${sp.name}`, disabled: reason(d), keywords: spellKeywords(sp),
        run: g => { g.act(action); },
      }));
    }
    if (sp.ritual && def.spellcasting.ritual && sp.level > 0) {
      const action: Action = { type: 'cast', spell: sp.name, ritual: true };
      const d = dry(x, action);
      out.push(mk({
        id: `ritual:${sp.id}`, group: 'Spells', icon: 'book', title: `Cast ${sp.name} as a ritual`,
        detail: '10 min longer · no slot', eyebrow: spellEyebrow(sp), go: 'Cast as a ritual', disabled: reason(d),
        rows: [['Effect', sp.summary], ['Takes', `${formatDuration((sp.time === 'minute' ? sp.castSeconds ?? MINUTE : 0) + 10 * MINUTE)} longer than normal; no slot spent`], ...also(d, 'cast')],
        keywords: `${spellKeywords(sp)} ritual no slot`, bias: -5,
        run: g => { g.act(action); },
      }));
    }
  }
  return out;
}

function spellRolls(x: X): Command[] {
  const { def, state: s } = x;
  const out: Command[] = [];
  for (const sp of castable(def, s)) {
    if (!sp.rolls) continue;
    const slot = sp.level > 0 ? lowestSlot(s, sp.level) ?? sp.level : 0;
    sp.rolls(slot).forEach((r, i) => out.push(rollCmd(x, {
      id: `roll:spell:${sp.id}:${i}`, title: `Roll ${sp.name} ${midTitle(r.label, def)}`, label: `${sp.name} · ${r.label}`, spec: r.spec,
      eyebrow: `Roll · ${sp.name}${sp.level ? ` (${ordinal(slot)} level)` : ''}`, kind: r.kind === 'attack' ? (sp.range === 'Touch' ? 'attack' : 'ranged-attack') : null,
      keywords: `${sp.name} spell ${r.kind} ${r.label}`, bias: -10,
    })));
  }
  return out;
}

// ── Attacks ───────────────────────────────────────────────────────

function attacks(x: X): Command[] {
  const { def, state: s } = x;
  const out: Command[] = [];
  for (const a of def.attacks) {
    const b = attackBonus(def, a);
    const dmg = damageSpec(def, a);
    const kind: RollKind = a.melee ? 'attack' : 'ranged-attack';
    const { mode, rows: modeRows, extra } = rollMode(x, kind);
    const ammo = a.ammo ? def.resources.find(r => r.id === a.ammo) : undefined;
    const variants: { opp: boolean }[] = a.melee ? [{ opp: false }, { opp: true }] : [{ opp: false }];
    for (const v of variants) {
      const action: Action = { type: 'attack', attack: a.id, ...(v.opp ? { opportunity: true } : {}) };
      const d = dry(x, action);
      const costs = [cost(x, v.opp ? 'reaction' : 'action')];
      if (ammo) costs.push(`1 ${singular(ammo.short)} (${s.resources[ammo.id] ?? 0} → ${Math.max(0, (s.resources[ammo.id] ?? 0) - 1)})`);
      const rows: Row[] = [
        ['To hit', d20Text(b)],
        ['Damage', `${a.unarmed ? dmg : dmg.replace(/\+/g, ' + ').replace(/-/g, ' − ')} ${a.damageType}`],
        ['Range', a.range],
        ['Costs', costs.join(' · ')],
        ...modeRows,
      ];
      if (a.note) rows.push(['Note', a.note]);
      rows.push(...also(d, 'combat'));
      const resetTray = x.rollMode !== 'normal';
      out.push(mk({
        id: `attack:${a.id}${v.opp ? ':opp' : ''}`, group: 'Attacks', icon: 'swords',
        title: v.opp ? `Opportunity attack: ${a.name}` : `Attack: ${a.name}`,
        detail: `${v.opp ? 'Reaction' : 'Action'} · ${d20Text(b)} · ${dmg} ${a.damageType}`,
        eyebrow: v.opp ? 'Reaction · when a creature leaves your reach' : `Weapon attack · ${a.melee ? 'melee' : 'ranged'}`,
        rows, go: 'Attack and roll', disabled: reason(d), ...(v.opp ? { bias: -5 } : {}),
        keywords: `attack weapon ${a.name} ${a.damageType} ${v.opp ? 'opportunity reaction oa' : ''} ${a.melee ? 'melee' : 'ranged'}`,
        run: g => {
          if (!g.act(action)) return;
          g.roll({ undoAction: 'attack', label: `${a.name} · to hit`, spec: d20(b) + extra, mode });
          if (resetTray) g.rollMode.set('normal');
        },
      }));
    }
  }
  return out;
}

const singular = (t: string) => t.replace(/s$/, '');

function attackRolls(x: X): Command[] {
  const out: Command[] = [];
  for (const a of x.def.attacks) {
    if (a.unarmed) continue;
    const spec = damageSpec(x.def, a);
    out.push(rollCmd(x, { id: `roll:dmg:${a.id}`, title: `Roll ${a.name} damage`, label: `${a.name} · damage`, spec, eyebrow: `Damage · ${a.damageType}`, keywords: `${a.name} damage weapon`, detail: `${spec} ${a.damageType}`, bias: -10 }));
    out.push(rollCmd(x, { id: `roll:crit:${a.id}`, title: `Roll ${a.name} critical damage`, label: `${a.name} · critical damage`, spec, crit: true, eyebrow: `Critical hit · ${a.damageType}`, rows: [['Rule', 'Roll all damage dice twice, add the modifier once']], keywords: `${a.name} crit critical damage weapon`, detail: `${damageSpec(x.def, a, true)} ${a.damageType}`, bias: -12 }));
  }
  return out;
}

// ── Actions ───────────────────────────────────────────────────────

const COMBAT_ACTIONS: { kind: 'dash' | 'disengage' | 'dodge' | 'help' | 'search' | 'use-object'; title: string; icon: string; effect: string; keywords: string }[] = [
  { kind: 'dash', title: 'Dash', icon: 'arrow', effect: 'Gain extra movement equal to your speed this turn', keywords: 'run move double speed' },
  { kind: 'disengage', title: 'Disengage', icon: 'arrow', effect: 'Your movement doesn’t provoke opportunity attacks this turn', keywords: 'retreat flee escape opportunity' },
  { kind: 'dodge', title: 'Dodge', icon: 'shield', effect: 'Attacks against you have disadvantage and you make DEX saves with advantage until your next turn', keywords: 'defend defense' },
  { kind: 'help', title: 'Help an ally', icon: 'hand', effect: 'An ally gets advantage on their next check, or their next attack on a creature within 5 ft of you', keywords: 'help assist advantage' },
  { kind: 'search', title: 'Search', icon: 'search', effect: 'Look for something: the DM may ask for Perception or Investigation', keywords: 'look perception investigation find' },
  { kind: 'use-object', title: 'Use an object', icon: 'hand', effect: 'Interact with a second object, or use one that needs an action', keywords: 'object item interact' },
];

function actions(x: X): Command[] {
  const { def, state: s, n } = x;
  const c = s.combat;
  const out: Command[] = [];

  // Combat flow
  if (!c) {
    for (const surprised of [false, true]) {
      const action: Action = { type: 'startCombat', ...(surprised ? { surprised: true } : {}) };
      const d = dry(s.rest ? { ...x, state: { ...s, rest: null } } : x, action);
      const { mode, rows, extra } = rollMode(x, 'initiative', 'dex');
      const initiative = d20Text(n.initiative) + extra;
      out.push(mk({
        id: surprised ? 'combat:start:surprised' : 'combat:start', group: 'Actions', icon: 'swords',
        title: surprised ? 'Start combat, surprised' : 'Start combat', detail: `Then roll initiative ${initiative}`,
        eyebrow: 'Combat', go: 'Start and roll initiative', disabled: reason(d),
        rows: [['Then', `Rolls initiative (${initiative}) and records it`], ...(surprised ? [['Surprised', 'No movement or actions on your first turn, no reactions until it ends'] as Row] : []), ...rows],
        keywords: 'combat fight initiative begin encounter start' + (surprised ? ' surprise ambush' : ''),
        run: g => g.moveOn(action, () => {
          g.roll({ undoAction: 'combat start', label: 'Initiative', spec: d20(n.initiative) + extra, mode, then: r => { g.act({ type: 'setInitiative', value: r.total }, { quiet: true }); } });
          if (x.rollMode !== 'normal') g.rollMode.set('normal');
        }),
      }));
    }
  } else {
    if (!c.turn) {
      const d = dry(x, { type: 'startTurn' });
      out.push(mk({
        id: 'turn:start', group: 'Actions', icon: 'play', title: 'Start your turn', detail: `Round ${c.round + 1}`, eyebrow: 'Combat · turn',
        rows: [['Result', `Round ${c.round + 1}: action, bonus action, reaction and movement reset`], ...also(d, 'turn'), ...(d.notice ? [['Note', d.notice] as Row] : [])],
        go: 'Start turn', disabled: reason(d), keywords: 'turn start begin my next round n',
        run: g => { g.act({ type: 'startTurn' }); },
      }));
    } else {
      const d = dry(x, { type: 'endTurn' });
      const left: string[] = [];
      if (x.turn?.action) left.push('action');
      if (x.turn?.bonus) left.push('bonus action');
      if (x.turn?.move) left.push(`${x.turn.move} ft of movement`);
      out.push(mk({
        id: 'turn:end', group: 'Actions', icon: 'check', title: 'End your turn', detail: `Round ${c.round}`, eyebrow: 'Combat · turn',
        rows: [['Unused', left.length ? left.join(', ') : 'Nothing'], ['Keeps', x.turn?.reaction ? 'Your reaction, until your next turn' : 'Reaction already used'], ...also(d, 'turn')],
        go: 'End turn', disabled: reason(d), keywords: 'turn end done finish pass e',
        run: g => { g.act({ type: 'endTurn' }); },
      }));
    }
    const d = dry(x, { type: 'endCombat' });
    out.push(mk({
      id: 'combat:end', group: 'Actions', icon: 'x', title: 'End combat', detail: c.round ? `After ${c.round} round${c.round === 1 ? '' : 's'}` : 'Before your first turn',
      eyebrow: 'Combat', go: 'End combat', disabled: reason(d),
      rows: [['Result', 'Back to exploring; time moves freely again'], ...(d.notice ? [['Then', d.notice] as Row] : [])],
      keywords: 'combat end finish over victory stop encounter',
      run: g => { g.act({ type: 'endCombat' }); },
    }));
  }

  out.push(mk({
    id: 'hit', group: 'Actions', icon: 'target', title: 'I’m hit…', detail: 'Incoming attack', eyebrow: 'Being attacked',
    rows: [['Effect', 'Enter the attack total, see whether it hits your AC, then Shield or take the damage'], ['AC', String(ac(x.def, x.state))]],
    go: 'Open', main: true, keywords: 'hit attacked attack incoming damage shield struck h',
    run: g => g.open({ kind: 'attack' }),
  }));

  // Turn tokens
  if (c) {
    for (const k of ['action', 'bonus', 'reaction'] as const) {
      const label = k === 'action' ? 'action' : k === 'bonus' ? 'bonus action' : 'reaction';
      const used = c[k];
      out.push(mk({
        id: `token:${k}`, group: 'Actions', icon: k === 'reaction' ? 'bolt' : 'check',
        title: used ? `Restore your ${label}` : `Mark your ${label} used`, detail: used ? 'Used' : 'Available',
        eyebrow: 'Turn token', go: used ? 'Restore' : 'Mark used',
        rows: [['Effect', used ? `Gives your ${label} back (a correction)` : `Spends your ${label} on something not listed here`]],
        keywords: `token ${label} ${k} spend restore correction ${k[0]}`,
        // A manual correction: never the top hit unless the query asks for it ("restore action").
        bias: -20,
        run: g => g.toggleToken(k),
      }));
    }
  }

  // Standard combat actions
  for (const ca of COMBAT_ACTIONS) {
    const action: Action = { type: 'combatAction', kind: ca.kind };
    const d = dry(x, action);
    out.push(mk({
      id: `ca:${ca.kind}`, group: 'Actions', icon: ca.icon, title: ca.title, detail: 'Action', eyebrow: 'Action',
      rows: [['Effect', ca.effect], ['Costs', cost(x, 'action')], ...also(d, 'combat'), ...(d.notice ? [['Note', d.notice] as Row] : [])],
      go: ca.title, disabled: reason(d), keywords: `action ${ca.keywords}`,
      run: g => { g.act(action); },
    }));
  }

  // Hide: Stealth against passive Perception
  {
    const stealth = n.skills.find(sk => sk.name === 'Stealth');
    const action: Action = { type: 'combatAction', kind: 'hide', success: true };
    const d = dry(x, action);
    const { mode, rows, extra } = rollMode(x, 'check', 'dex');
    out.push(mk({
      id: 'ca:hide', group: 'Actions', icon: 'moon', title: 'Hide', detail: `Action · Stealth ${signed(stealth?.bonus ?? 0)}`, eyebrow: 'Action · Stealth check',
      rows: [['Effect', 'Marks you hidden and rolls Stealth against their passive Perception'], ['If seen', 'Clear Hidden in the inspector'], ['Costs', cost(x, 'action')], ...rows],
      go: 'Hide and roll', disabled: reason(d), keywords: 'action hide stealth sneak hidden',
      run: g => {
        if (!g.act(action)) return;
        g.roll({ undoAction: 'hide', label: 'Stealth · hide', spec: d20(stealth?.bonus ?? 0) + extra, mode });
        if (x.rollMode !== 'normal') g.rollMode.set('normal');
      },
    }));
  }

  // Contested actions: roll Athletics first, then record the outcome
  const athletics = n.skills.find(sk => sk.name === 'Athletics')?.bonus ?? 0;
  const contests: { kind: 'grapple' | 'shove' | 'escape'; title: string; effect: string; show: boolean }[] = [
    { kind: 'grapple', title: 'Grapple', effect: 'Speed 0 for the target while you hold it; needs a free hand', show: true },
    { kind: 'shove', title: 'Shove', effect: 'Knock the target prone or push it 5 ft away', show: true },
    { kind: 'escape', title: 'Escape a grapple', effect: 'End the grappled condition on yourself', show: s.conditions.some(cn => cn.id === 'grappled') },
  ];
  for (const ct of contests) {
    if (!ct.show) continue;
    for (const success of [true, false]) {
      const action: Action = { type: 'combatAction', kind: ct.kind, success };
      const d = dry(x, action);
      out.push(mk({
        id: `ca:${ct.kind}:${success ? 'won' : 'lost'}`, group: 'Actions', icon: 'hand',
        title: `${ct.title}: ${success ? 'won' : 'lost'} the contest`, detail: `Action · Athletics ${signed(athletics)}`,
        eyebrow: 'Action · contested check',
        rows: [['Effect', ct.effect], ['Roll', `Your Athletics ${signed(athletics)}${ct.kind === 'escape' ? ' or Acrobatics' : ''} against theirs: roll it first`], ['Costs', cost(x, 'action')], ...also(d, 'combat')],
        go: success ? 'Record the win' : 'Record the loss', disabled: reason(d),
        keywords: `action contest athletics ${ct.kind} ${success ? 'won success' : 'lost failed'}`,
        run: g => { g.act(action); },
      }));
    }
  }

  // Prone
  const prone = s.conditions.some(cn => cn.id === 'prone');
  {
    const action: Action = prone ? { type: 'standUp' } : { type: 'dropProne' };
    const d = dry(x, action);
    out.push(mk({
      id: prone ? 'stand' : 'prone:drop', group: 'Actions', icon: 'arrow', title: prone ? 'Stand up' : 'Drop prone',
      detail: prone ? (c ? 'Half your speed' : 'No cost outside combat') : 'No movement needed', eyebrow: 'Movement',
      rows: [['Effect', prone ? 'Ends prone; costs half your speed in combat' : 'Ranged attacks against you get disadvantage; melee ones within 5 ft get advantage'], ...also(d, null)],
      go: prone ? 'Stand up' : 'Drop prone', disabled: reason(d), keywords: 'prone stand up get up drop down lie',
      run: g => { g.act(action); },
    }));
  }

  // Ongoing states
  if (s.conc) {
    const d = dry(x, { type: 'dropConcentration' });
    out.push(mk({
      id: 'conc:drop', group: 'Actions', icon: 'x', title: `End concentration on ${s.conc.spell}`,
      detail: s.conc.endsAt !== null ? `${formatRemaining(s.conc.endsAt - s.clock.now)} left` : 'No set end', eyebrow: 'Concentration',
      rows: [['Effect', `${s.conc.spell} ends now`], ...also(d, null)], go: 'End it', disabled: reason(d), keywords: 'concentration conc drop end stop',
      run: g => { g.act({ type: 'dropConcentration' }); },
    }));
  }
  if (s.readied) {
    const d = dry(x, { type: 'releaseReadied' });
    out.push(mk({
      id: 'readied:release', group: 'Actions', icon: 'bolt', title: `Release: ${s.readied.response}`, detail: `Reaction · when ${s.readied.trigger}`, eyebrow: 'Readied action',
      rows: [['Trigger', s.readied.trigger], ['Costs', cost(x, 'reaction')], ...also(d, 'combat')], go: 'Release it', disabled: reason(d), keywords: 'ready readied release trigger reaction',
      run: g => { g.act({ type: 'releaseReadied' }); },
    }));
  }
  if (s.hidden) out.push(mk({ id: 'hidden:clear', group: 'Actions', icon: 'x', title: 'Stop hiding', detail: 'You were found or revealed yourself', eyebrow: 'Hidden', go: 'Clear hidden', keywords: 'hidden hide found seen revealed', run: g => { g.act({ type: 'setHidden', hidden: false }); } }));
  if (s.grappling) {
    const g0 = s.grappling;
    out.push(mk({ id: 'grapple:release', group: 'Actions', icon: 'hand', title: `Release ${g0.target}`, detail: 'Free', eyebrow: 'Grappling', go: 'Release', keywords: 'grapple release let go', run: g => { g.act({ type: 'releaseGrapple' }); } }));
    out.push(mk({ id: 'grapple:drag', group: 'Actions', icon: 'arrow', title: g0.dragging ? 'Stop dragging' : `Drag ${g0.target}`, detail: g0.dragging ? 'Full speed again' : 'Speed halved', eyebrow: 'Grappling', go: g0.dragging ? 'Stop' : 'Drag', keywords: 'grapple drag carry move', run: g => { g.act({ type: 'setDragging', dragging: !g0.dragging }); } }));
  }
  out.push(mk({
    id: 'inspiration', group: 'Actions', icon: 'sparkle', title: s.inspiration ? 'Spend Inspiration' : 'Gain Inspiration',
    detail: s.inspiration ? 'Advantage on one roll' : 'The DM awarded it', eyebrow: 'Inspiration (from the DM)', go: s.inspiration ? 'Spend' : 'Gain',
    rows: [['Effect', s.inspiration ? 'Advantage on one attack, save or check. Type adv before rolling' : 'Hold one Inspiration to spend later for advantage']],
    keywords: 'inspiration dm award advantage heroic',
    run: g => { if (g.act({ type: 'setInspiration', value: !s.inspiration }) && s.inspiration) g.rollMode.set('advantage'); },
  }));
  if (s.hp <= 0 && !s.death.dead && !s.death.stable) {
    const d = dry(x, { type: 'stabilized', source: 'an ally' });
    out.push(mk({ id: 'death:stable', group: 'Actions', icon: 'heart', title: 'Stabilised by an ally', detail: 'No more death saves', eyebrow: 'Dying', go: 'Mark stable', disabled: reason(d), rows: also(d, null), keywords: 'stable stabilized stabilised medicine kit spare the dying dying', run: g => { g.act({ type: 'stabilized', source: 'an ally' }); } }));
  }
  if (s.death.dead || s.exhaustion >= 6) {
    out.push(mk({ id: 'death:revive', group: 'Actions', icon: 'heart', title: 'Returned to life', detail: 'Revivify or similar', eyebrow: 'Dead', go: 'Return with 1 HP', keywords: 'revive revivify raise dead resurrect life', run: g => { g.act({ type: 'revive', hp: 1, source: 'returned to life' }); } }));
  }

  // Class features with uses
  for (const r of def.resources) {
    if (r.internal) continue;
    const left = s.resources[r.id] ?? 0;
    for (const u of r.uses) {
      const variants: { suffix: string; includeSelf?: boolean; drink?: boolean }[] = [{ suffix: '' }];
      if (def.mantle && r.id === def.mantle.resource && u.id === 'mantle') variants.push({ suffix: ', you too', includeSelf: true });
      if (u.roll && u.heals) variants.push({ suffix: ' on yourself', drink: true });
      for (const v of variants) {
        const action: Action = { type: 'useResource', resource: r.id, use: u.id, ...(v.includeSelf ? { includeSelf: true } : {}), ...(v.drink ? { target: 'yourself' } : {}) };
        const d = dry(x, action);
        const rows: Row[] = [['Effect', u.note], ['Costs', `${cost(x, u.time, u.seconds)} · ${r.short} ${left} → ${Math.max(0, left - 1)}`]];
        if (u.roll) rows.push(['Roll', v.drink ? `${u.roll}, healed automatically` : u.roll]);
        rows.push(...also(d, 'resource'));
        const spec = u.roll;
        out.push(mk({
          id: `use:${r.id}:${u.id}${v.includeSelf ? ':self' : ''}${v.drink ? ':drink' : ''}`, group: 'Actions', icon: r.recharge === 'never' ? 'bag' : 'sparkle',
          title: `${u.label}${v.suffix}`, detail: `${timeLabel(u.time, u.seconds)} · ${left}/${r.max} left`, eyebrow: r.name, rows,
          go: u.label, disabled: reason(d), keywords: `${r.name} ${r.short} ${u.label} feature use ${r.die ?? ''}`,
          run: g => {
            if (!g.act(action)) return;
            if (spec) g.roll({ undoAction: 'use', label: u.label, spec, mode: 'normal', ...(v.drink ? { then: res => { g.act({ type: 'heal', amount: Math.max(1, res.total), source: r.name.toLowerCase() }); } } : {}) });
          },
        }));
      }
    }
  }

  // Flash of Genius
  const fg = def.flashOfGenius;
  if (fg) {
    const d = dry(x, { type: 'flashOfGenius', target: '' });
    const left = s.resources[fg.resource] ?? 0;
    out.push(mk({
      id: 'flash', group: 'Actions', icon: 'bolt', title: 'Flash of Genius', detail: `Reaction · +${fg.bonus} · ${left} left`, eyebrow: 'Reaction · class feature',
      rows: [['Effect', `+${fg.bonus} to an ability check or saving throw by you or a creature you can see within ${fg.rangeFt} ft`], ['Not for', 'Attack rolls'], ['Costs', `${cost(x, 'reaction')} · uses ${left} → ${Math.max(0, left - 1)}`]],
      go: 'Use Flash of Genius', disabled: reason(d), keywords: 'flash genius reaction bonus check save',
      run: g => { g.act({ type: 'flashOfGenius', target: '' }); },
    }));
  }

  out.push(...cannon(x));
  return out;
}

function cannon(x: X): Command[] {
  const cd = x.def.cannon;
  if (!cd) return [];
  const s = x.state;
  const out: Command[] = [];
  if (!s.cannon) {
    const d = dry(x, { type: 'buildCannon', form: 'ballista' });
    const free = (s.resources[cd.freeResource] ?? 0) > 0;
    out.push(mk({
      id: 'cannon:build', group: 'Actions', icon: 'cog', title: `Build ${cd.name}…`, detail: `Action · ${free ? 'free build' : 'costs a spell slot'}`,
      eyebrow: 'Eldritch Cannon', go: 'Choose a form', disabled: reason(d), main: true,
      rows: [['Effect', `Choose a form and size; ${cd.name} lasts ${formatDuration(cd.durationSec)}`], ['Needs', 'Smith’s or woodcarver’s tools in hand'], ['Costs', `${cost(x, 'action')} · ${free ? 'the free build' : 'a spell slot'}`]],
      keywords: `cannon build eldritch turret ${cd.name}`,
      run: g => g.open({ kind: 'cannon' }),
    }));
    return out;
  }
  const c0 = s.cannon;
  const form = cd.forms.find(f => f.id === c0.form) ?? cd.forms[0];
  const range: Row = ['Range', c0.inRange ? `You are within ${cd.rangeFt} ft` : `More than ${cd.rangeFt} ft away: move closer first`];
  const moves = c0.legs ? [false, true] : [false];
  if (form.id === 'protector') {
    for (const self of [false, true]) {
      const d = dry(x, { type: 'activateCannon', protect: { amount: 1, self } });
      const r0 = form.rolls[0];
      out.push(mk({
        id: `cannon:protector${self ? ':self' : ''}`, group: 'Actions', icon: 'cog', title: `${cd.name}: Protector${self ? ', you too' : ''}`,
        detail: `Bonus action · ${r0?.spec ?? ''} temp HP`, eyebrow: `Eldritch Cannon · ${form.name}`, go: 'Activate and roll', disabled: reason(d),
        rows: [['Effect', form.summary], ['You', self ? 'Within 10 ft: you gain the temporary HP too' : 'Not within 10 ft of it'], range, ['Costs', cost(x, 'bonus')]],
        keywords: `cannon ${cd.name} protector temp hp activate bonus`,
        run: g => {
          if (!r0) { g.act({ type: 'activateCannon', protect: { amount: 1, self } }); return; }
          g.roll({ label: `${cd.name} · ${r0.label}`, spec: r0.spec, mode: 'normal', then: res => { g.act({ type: 'activateCannon', protect: { amount: Math.max(1, res.total), self } }); } });
        },
      }));
    }
  } else {
    for (const move of moves) {
      const action: Action = { type: 'activateCannon', ...(move ? { move: true } : {}) };
      const d = dry(x, action);
      const r0 = form.rolls[0];
      const attack = r0?.kind === 'attack' ? rollMode(x, 'ranged-attack') : null;
      const resetTray = !!attack && x.rollMode !== 'normal';
      out.push(mk({
        id: `cannon:fire${move ? ':move' : ''}`, group: 'Actions', icon: 'cog', title: move ? `${cd.name}: move ${cd.moveFt} ft, then ${form.name}` : `${cd.name}: ${form.name}`,
        detail: `Bonus action · ${form.summary}`, eyebrow: `Eldritch Cannon · ${form.name}`, go: r0 ? 'Activate and roll' : 'Activate', disabled: reason(d),
        rows: [['Effect', form.summary], range, ['Costs', cost(x, 'bonus')], ...(r0 ? [['Rolls', form.rolls.map(r => `${r.label} ${r.spec}`).join(' · ')] as Row] : []), ...(attack?.rows ?? [])],
        keywords: `cannon ${cd.name} ${form.name} activate shoot fire bonus ${move ? 'move walk' : ''}`,
        run: g => {
          if (!g.act(action) || !r0) return;
          g.roll({ undoAction: 'activation', label: `${cd.name} · ${r0.label}`, spec: r0.spec + (attack?.extra ?? ''), mode: attack?.mode ?? 'normal' });
          if (resetTray) g.rollMode.set('normal');
        },
      }));
    }
  }
  const dd = dry(x, { type: 'dismissCannon' });
  out.push(mk({
    id: 'cannon:dismiss', group: 'Actions', icon: 'x', title: `Dismiss ${cd.name}`, detail: 'Action · the build isn’t refunded', eyebrow: 'Eldritch Cannon',
    rows: [['Costs', cost(x, 'action')], ['HP', `${c0.hp} HP, ${formatRemaining(c0.endsAt - s.clock.now)} left`]], go: 'Dismiss', disabled: reason(dd),
    keywords: `cannon ${cd.name} dismiss remove unsummon`, run: g => { g.act({ type: 'dismissCannon' }); },
  }));
  out.push(mk({
    id: 'cannon:range', group: 'Actions', icon: 'target', title: c0.inRange ? `${cd.name} is out of range` : `${cd.name} is back in range`,
    detail: `${cd.rangeFt} ft to activate it`, eyebrow: 'Eldritch Cannon', go: c0.inRange ? 'Mark out of range' : 'Mark in range',
    keywords: `cannon ${cd.name} range distance far near`, run: g => { g.act({ type: 'cannonRange', inRange: !c0.inRange }); },
  }));
  return out;
}

function cannonRolls(x: X): Command[] {
  const cd = x.def.cannon, c0 = x.state.cannon;
  if (!cd || !c0) return [];
  const form = cd.forms.find(f => f.id === c0.form);
  return (form?.rolls ?? []).map((r, i) => rollCmd(x, {
    id: `roll:cannon:${form!.id}:${i}`, title: `Roll ${cd.name} ${midTitle(r.label, x.def)}`, label: `${cd.name} · ${r.label}`, spec: r.spec,
    eyebrow: `Roll · ${cd.name} (${form!.name})`, kind: r.kind === 'attack' ? 'ranged-attack' : null, keywords: `cannon ${cd.name} ${form!.name} ${r.kind}`, bias: -10,
  }));
}

// ── Rolls ─────────────────────────────────────────────────────────

function rolls(x: X): Command[] {
  const { def, state: s, n } = x;
  const out: Command[] = [];
  for (const sk of n.skills) {
    const rank = sk.rank === 2 ? 'expertise' : sk.rank === 1 ? 'proficient' : n.half ? `Jack of All Trades (${signed(n.half)})` : 'not proficient';
    const rows: Row[] = [['Bonus', `${signed(sk.bonus)}, ${rank}`]];
    if (sk.name === 'Perception') rows.push(['Passive', String(n.passivePerception)]);
    if (sk.name === 'Investigation') rows.push(['Passive', String(n.passiveInvestigation)]);
    if (sk.name === 'Insight') rows.push(['Passive', String(n.passiveInsight)]);
    out.push(rollCmd(x, {
      id: `roll:skill:${sk.name}`, title: `Roll ${sk.name}`, label: sk.name, spec: d20(sk.bonus), eyebrow: `Ability check · ${abilityName(sk.ability)}`,
      rows, kind: 'check', ability: sk.ability, keywords: `skill check ${abilityShort(sk.ability)} ${abilityName(sk.ability)}`,
    }));
  }
  for (const a of ABILITIES) {
    const b = n.saves[a.id];
    const prof = def.saveProf.includes(a.id);
    const rows: Row[] = [['Bonus', `${signed(b)}, ${prof ? 'proficient' : 'not proficient'}${def.saveBonus ? ` (includes ${signed(def.saveBonus)} from items)` : ''}`]];
    for (const note of def.saveNotes) rows.push(['Note', note]);
    out.push(rollCmd(x, {
      id: `roll:save:${a.id}`, title: `Roll ${a.name} save`, label: `${a.short} save`, spec: d20(b), eyebrow: `Saving throw · ${a.name}`, icon: 'shield',
      rows, kind: 'save', ability: a.id, keywords: `save saving throw ${a.short} ${a.id}`,
    }));
  }
  for (const a of ABILITIES) {
    const b = n.checks[a.id];
    out.push(rollCmd(x, {
      id: `roll:check:${a.id}`, title: `Roll ${a.name} check`, label: `${a.short} check`, spec: d20(b), eyebrow: `Ability check · ${a.name}`,
      rows: [['Bonus', `${signed(b)}, ability modifier${n.half ? ` + Jack of All Trades ${signed(n.half)}` : ''}`], ['Use for', a.hint]],
      kind: 'check', ability: a.id, keywords: `ability check raw ${a.short} ${a.id}`,
    }));
  }
  for (const t of n.tools) {
    out.push(rollCmd(x, {
      id: `roll:tool:${t.id}`, title: `Roll ${t.name}`, label: t.name, spec: d20(t.bonus), eyebrow: `Tool check · ${abilityName(t.ability)}`,
      rows: [['Bonus', `${signed(t.bonus)}, ${t.expertise ? 'expertise' : 'proficient'}`], ...(t.note ? [['Use for', t.note] as Row] : [])],
      kind: 'check', ability: t.ability, keywords: `tool tools check ${abilityShort(t.ability)}`,
    }));
  }
  def.extraChecks.forEach((e, i) => {
    const b = n.mods[e.ability] + e.bonus;
    out.push(rollCmd(x, {
      id: `roll:extra:${i}`, title: `Roll ${e.label}`, label: e.label.split(' (')[0], spec: d20(b), eyebrow: `Ability check · ${abilityName(e.ability)}`,
      rows: [['Bonus', signed(b)], ['Note', e.note]], kind: 'check', ability: e.ability, keywords: 'check lore special',
    }));
  });
  out.push(rollCmd(x, {
    id: 'roll:init', title: 'Roll initiative', label: 'Initiative', spec: d20(n.initiative), eyebrow: 'Ability check · Dexterity',
    rows: [['Bonus', `${signed(n.initiative)}${n.half ? `, includes Jack of All Trades ${signed(n.half)}` : ''}`], ['Then', s.combat ? 'Records your initiative for this combat' : 'Start combat to record it, or use Start combat']],
    kind: 'initiative', ability: 'dex', keywords: 'init initiative combat order dex',
    after: s.combat ? (g, r) => { g.act({ type: 'setInitiative', value: r.total }, { quiet: true }); } : undefined,
  }));
  {
    const d = dry(x, { type: 'deathSave', natural: 10 });
    const { rows } = rollMode(x, 'death');
    out.push(mk({
      id: 'roll:death', group: 'Rolls', icon: 'heart', title: 'Roll a death save', detail: `d20${def.saveBonus ? ` ${signed(def.saveBonus)}` : ''} · ${s.death.s} ✓ / ${s.death.f} ✗`,
      eyebrow: 'Death saving throw', go: 'Roll', disabled: reason(d),
      rows: [['Rule', `10 or higher succeeds${def.saveBonus ? ` (you add ${signed(def.saveBonus)})` : ''}; a natural 1 counts twice; a natural 20 brings you back with 1 HP`], ['So far', `${s.death.s} successes, ${s.death.f} failures`], ...rows],
      keywords: 'ds death save dying unconscious 0 hp', run: g => g.rollDeathSave(),
    }));
  }
  if (s.conc && s.concSaves.length) {
    const dc = s.concSaves[0];
    out.push(mk({
      id: 'roll:conc', group: 'Rolls', icon: 'shield', title: `Roll concentration save (DC ${dc})`, detail: d20Text(n.saves.con), eyebrow: `Constitution save · keep ${s.conc.spell}`,
      rows: [['Bonus', signed(n.saves.con)], ['On a fail', `${s.conc.spell} ends`], ...(s.concSaves.length > 1 ? [['Pending', `${s.concSaves.length - 1} more after this`] as Row] : []), ...rollMode(x, 'save', 'con').rows],
      go: 'Roll', keywords: 'concentration conc save con constitution keep', run: g => g.rollConcSave(),
    }));
  }
  out.push(rollCmd(x, { id: 'roll:d20', title: 'Roll a d20', label: 'd20', spec: '1d20', eyebrow: 'Roll', kind: null, keywords: 'd20 die dice plain' }));
  for (const m of ['advantage', 'disadvantage', 'normal'] as const) out.push(modeCmd(x, m));
  out.push(...spellRolls(x), ...attackRolls(x), ...cannonRolls(x));
  return out;
}

function modeCmd(x: X, m: RollMode): Command {
  return mk({
    id: `mode:${m}`, group: 'Rolls', icon: 'dice', title: m === 'normal' ? 'Next roll normal' : `Next roll with ${m}`,
    detail: x.rollMode === m ? 'Already set' : m === 'normal' ? 'Clear advantage or disadvantage' : 'Applies to the next d20 roll',
    eyebrow: 'Roll mode', go: 'Set', keywords: m === 'advantage' ? 'adv advantage mode next' : m === 'disadvantage' ? 'dis disadvantage mode next' : 'normal mode clear flat',
    rows: [['Effect', m === 'normal' ? 'The next d20 rolls once' : `The next d20 roll uses ${m}, then the tray goes back to normal`], ['Now', `Tray is on ${x.rollMode}`]],
    run: g => g.rollMode.set(m),
  });
}

// ── Satchel ───────────────────────────────────────────────────────

function satchel(x: X): Command[] {
  const { def, state: s } = x;
  const out: Command[] = [];
  const c = s.combat;
  const free = (kind: 'draw' | 'stow') => !c ? 'no action outside combat' : def.houseRules.freeDrawStow ? `free ${kind}` : 'free object interaction';
  const label = (id: string | null) => id ? handItem(def, s, id)?.label ?? 'something' : 'empty';
  for (const it of handItems(def, s)) {
    const inL = s.hands.left === it.id, inR = s.hands.right === it.id;
    if (inL || inR) {
      const hand: Hand = inR ? 'right' : 'left';
      const both = inL && inR;
      let action: Action = { type: 'stow', hand, via: 'free' };
      let d = dry(x, action);
      let via = it.donAction ? 'Action (doff)' : free('stow');
      if (!d.ok && c && !it.donAction) {
        const alt: Action = { type: 'stow', hand, via: 'action' };
        const d2 = dry(x, alt);
        if (d2.ok) { action = alt; d = d2; via = 'Use an Object action'; }
      }
      const rows: Row[] = [['Effect', `${both ? 'Both hands' : `${cap(hand)} hand`}: ${it.label} → empty`], ['Costs', via]];
      if (d.ok && focusReady(def, s) && !focusReady(def, d.state)) rows.push(['Warning', 'No spellcasting focus left in hand: you can’t cast until you draw one']);
      if (def.arcaneFirearm && it.id === def.arcaneFirearm.item) rows.push(['Warning', `Lose the wand’s +${def.arcaneFirearm.die} on spell damage`]);
      if (it.shieldAc) rows.push(['AC', `−${it.shieldAc} while it’s off`]);
      out.push(mk({
        id: `stow:${it.id}`, group: 'Satchel', icon: 'bag', title: `Stow ${it.label}`, detail: `${both ? 'Both hands' : `${cap(hand)} hand`} · ${via}`,
        eyebrow: 'Hands', rows, go: 'Stow', disabled: reason(d), keywords: `stow put away sheathe hands ${it.label}`,
        run: g => { g.act(action); },
      }));
      const dropAction: Action = { type: 'drop', hand };
      const dd = dry(x, dropAction);
      if (!it.worn) out.push(mk({
        id: `drop:${it.id}`, group: 'Satchel', icon: 'arrow', title: `Drop ${it.label}`, detail: 'No action', eyebrow: 'Hands',
        rows: [['Effect', `${it.label} falls at your feet; picking it up later takes an interaction`]], go: 'Drop', disabled: reason(dd),
        keywords: `drop let go hands ${it.label}`, run: g => { g.act(dropAction); },
      }));
    } else {
      const extra = it.id.startsWith('inventory:');
      const empty: Hand | null = !s.hands.right ? 'right' : !s.hands.left ? 'left' : null;
      // No room: swap out one thing that isn't a strapped-on shield (one free interaction per turn).
      const heldIds = [...new Set([s.hands.left, s.hands.right].filter((h): h is string => !!h))];
      const swapHand: Hand | null = it.donAction ? null
        : it.hands === 1 && !empty ? (['right', 'left'] as const).find(h => !handItem(def, s, s.hands[h])?.donAction) ?? null
        : it.hands === 2 && heldIds.length === 1 && !handItem(def, s, heldIds[0])?.donAction ? (s.hands.right ? 'right' : 'left')
        : null;
      const hand: Hand = it.hands === 2 ? 'left' : empty ?? swapHand ?? 'right';
      const rows: Row[] = [];
      let steps: Action[];
      let d: Dry;
      let via: string;
      if (swapHand) {
        let action: Action = { type: 'equip', hand: swapHand, item: it.id, via: 'free', swap: true };
        d = dry(x, action);
        via = !c ? 'no action outside combat' : def.houseRules.freeDrawStow ? 'free stow + free draw' : 'free object interaction';
        if (!d.ok && c) {
          const alt: Action = { ...action, via: 'action' };
          const d2 = dry(x, alt);
          if (d2.ok) { action = alt; d = d2; via = 'Use an Object action (the free switch is used)'; }
        }
        steps = [action];
        rows.push(['Effect', `${it.hands === 2 ? 'Both hands' : `${cap(swapHand)} hand`}: ${label(s.hands[swapHand])} → ${it.label} (stowed)`]);
      } else {
        let action: Action = { type: 'equip', hand, item: it.id, via: 'free' };
        d = dry(x, action);
        via = it.donAction ? 'Action (don)' : free('draw');
        if (!d.ok && c && !it.donAction) {
          const alt: Action = { type: 'equip', hand, item: it.id, via: 'action' };
          const d2 = dry(x, alt);
          if (d2.ok) { action = alt; d = d2; via = 'Use an Object action'; }
        }
        steps = [action];
        rows.push(['Effect', it.hands === 2 ? `Both hands: ${it.label}` : `${cap(hand)} hand: ${label(s.hands[hand])} → ${it.label}`]);
      }
      rows.push(['Costs', via]);
      if (it.focus && def.spellcasting.focusRequired) rows.push(['Focus', 'Counts as your spellcasting focus']);
      if (d.ok && focusReady(def, s) && !focusReady(def, d.state)) rows.push(['Warning', 'No spellcasting focus left in hand: you can’t cast until you draw one']);
      if (swapHand && def.arcaneFirearm && s.hands[swapHand] === def.arcaneFirearm.item) rows.push(['Warning', `Lose the wand’s +${def.arcaneFirearm.die} on spell damage`]);
      if (it.shieldAc) rows.push(['AC', `+${it.shieldAc} while held`]);
      const attack = def.attacks.find(a => a.requires === it.id);
      if (attack) rows.push(['Attack', `${attack.name}: ${d20Text(attackBonus(def, attack))}, ${damageSpec(def, attack)} ${attack.damageType}`]);
      const run = steps;
      out.push(mk({
        id: `draw:${it.id}`, group: 'Satchel', icon: it.focus ? 'wand' : 'hand', title: `Draw ${it.label}`,
        detail: swapHand ? `Swap for ${label(s.hands[swapHand])} · ${via}` : `${it.hands === 2 ? 'Both hands' : `${cap(hand)} hand`} · ${via}`,
        eyebrow: swapHand ? 'Hands · swap' : 'Hands', rows, go: swapHand ? 'Swap' : 'Draw', disabled: reason(d),
        keywords: `draw equip hold take out wield swap hands ${it.label}`, ...(extra ? { bias: -4 } : {}),
        run: g => { for (const a of run) if (!g.act(a)) return; },
      }));
    }
  }
  out.push(mk({ id: 'go:satchel:items', group: 'Satchel', icon: 'bag', title: 'Open the satchel', detail: 'Items and hands', eyebrow: 'Screen', go: 'Open', main: true, keywords: 'satchel inventory items bag gear', run: g => g.go('satchel') }));
  return out;
}

// ── Rest & time ───────────────────────────────────────────────────

function restAndTime(x: X): Command[] {
  const { def, state: s } = x;
  const out: Command[] = [];
  const shortBack = def.resources.filter(r => r.recharge === 'short' && !r.internal).map(r => r.name);
  {
    const d = dry(x, { type: 'shortRest' });
    out.push(mk({
      id: 'rest:short', group: 'Rest & time', icon: 'moon', title: 'Short rest…', detail: '1 hour', eyebrow: 'Rest', go: 'Start rest', disabled: reason(d), main: true,
      rows: [['Takes', '1 hour, then spend Hit Dice'], ['Hit Dice', `${s.hitDice}/${def.level} (d${def.hitDie})`], ...(shortBack.length ? [['Recovers', shortBack.join(', ')] as Row] : [])],
      keywords: 'rest short breather hit dice hd recover', run: g => g.open({ kind: 'rest', rest: 'short' }),
    }));
  }
  {
    const d = dry(x, { type: 'longRest' });
    const soft = !d.ok && d.code === 'long-rest-too-soon';
    out.push(mk({
      id: 'rest:long', group: 'Rest & time', icon: 'moon', title: 'Long rest…', detail: '8 hours', eyebrow: 'Rest', go: 'Start rest', disabled: soft ? undefined : reason(d), main: true,
      rows: [['Takes', '8 hours'], ['Recovers', 'All HP, spell slots and features; half your Hit Dice'], ...(soft ? [['Careful', d.error!] as Row] : [])],
      keywords: 'rest long sleep night recover slots', run: g => g.open({ kind: 'rest', rest: 'long' }),
    }));
  }
  if (s.rest) {
    const d = dry(x, { type: 'spendHitDie', face: 1 });
    const con = x.n.mods.con;
    const physical = x.settings.physical;
    out.push(mk({
      id: 'rest:hd', group: 'Rest & time', icon: 'heart', title: 'Spend a Hit Die', detail: `d${def.hitDie} ${signed(con)} · ${s.hitDice} left`, eyebrow: 'Short rest',
      rows: [['Heals', `d${def.hitDie} ${signed(con)}`], ['Left', `${s.hitDice}/${def.level}`]], go: 'Spend and roll', disabled: reason(d),
      keywords: 'hit die dice hd spend heal rest',
      run: g => {
        if (physical) g.roll({ label: 'Hit die', spec: `1d${def.hitDie}`, mode: 'normal', requireFaces: true, engineFace: true, then: r => { g.act({ type: 'spendHitDie', face: r.total }); } });
        else g.act({ type: 'spendHitDie' });
      },
    }));
    out.push(mk({
      id: 'rest:finish', group: 'Rest & time', icon: 'check', title: 'Finish the short rest', detail: s.rest.spent ? `${s.rest.spent} Hit Dice spent` : 'No Hit Dice spent',
      eyebrow: 'Short rest', rows: [...(s.rest.song && s.rest.spent ? [['Song of Rest', `${s.rest.song} extra if you spent a Hit Die`] as Row] : [])], go: 'Finish',
      keywords: 'rest finish done end short', run: g => g.moveOn({ type: 'finishRest' }),
    }));
  }
  for (const [secs, label] of [[MINUTE, '1 minute'], [10 * MINUTE, '10 minutes'], [HOUR, '1 hour']] as const) {
    out.push(waitCmd(x, secs, `Wait ${label}`, `wait:${secs}`));
  }
  out.push(mk({
    id: 'time:advance', group: 'Rest & time', icon: 'clock', title: 'Advance time…', detail: formatClock(s.clock.now), eyebrow: 'Time', go: 'Open', main: true,
    rows: [['Now', formatClock(s.clock.now)], ['Tip', 'Type +2h or wait 30 min here to skip directly']],
    keywords: 'time advance skip clock travel wait later', run: g => g.open({ kind: 'time' }),
  }));
  out.push(mk({
    id: 'effect:add', group: 'Rest & time', icon: 'sparkle', title: 'Track an effect…', detail: 'Custom timer', eyebrow: 'Effects', go: 'Open', main: true,
    rows: [['Effect', 'Count down a buff, potion or anything else on the game clock']], keywords: 'effect timer buff track countdown duration custom',
    run: g => g.open({ kind: 'effect' }),
  }));
  for (const e of s.effects) {
    out.push(mk({
      id: `effect:end:${e.id}`, group: 'Rest & time', icon: 'x', title: `End ${e.name}`, detail: e.endsAt !== null ? `${formatRemaining(e.endsAt - s.clock.now)} left` : 'No end time',
      eyebrow: 'Effect', go: 'End it', rows: e.note ? [['Note', e.note]] : [], keywords: `effect end remove stop ${e.name}`,
      run: g => { g.act({ type: 'removeEffect', id: e.id }); },
    }));
  }
  for (const r of def.resources) {
    if (!r.ammo || !(s.ammoFired[r.id] > 0)) continue;
    const d = dry(x, { type: 'recoverAmmo', resource: r.id });
    out.push(mk({
      id: `ammo:${r.id}`, group: 'Rest & time', icon: 'search', title: `Recover ${r.short}`, detail: `1 minute · half of ${s.ammoFired[r.id]} fired`, eyebrow: 'After the fight',
      rows: [['Recovers', `${Math.floor(s.ammoFired[r.id] / 2)} of ${s.ammoFired[r.id]} ${r.short}`], ['Takes', '1 minute of searching']], go: 'Search', disabled: reason(d),
      keywords: `ammo ammunition recover bolts arrows ${r.short}`, run: g => { g.act({ type: 'recoverAmmo', resource: r.id }); },
    }));
  }
  return out;
}

function waitCmd(x: X, seconds: number, title: string, id: string): Command {
  const now = x.state.clock.now;
  const action: Action = { type: 'advance', seconds, reason: 'waiting' };
  // A preview must not report a random Song of Rest roll as though it happened.
  const d = dry(x.state.rest ? { ...x, state: { ...x.state, rest: null } } : x, action);
  return mk({
    id, group: 'Rest & time', icon: 'clock', title, detail: `${formatClock(now)} → ${formatClock(now + seconds)}`, eyebrow: 'Time',
    rows: [['Clock', `${formatClock(now)} → ${formatClock(now + seconds)}`], ...(x.state.rest ? [['Rest', 'Closes your short rest'] as Row] : []), ...also(d, 'time', 4)], go: 'Wait', disabled: reason(d),
    keywords: 'wait time advance pass skip clock later', run: g => g.moveOn(action),
  });
}

// ── Conditions ────────────────────────────────────────────────────

function conditions(x: X): Command[] {
  const s = x.state;
  const out: Command[] = [];
  for (const cd of CONDITIONS) {
    const active = s.conditions.find(c => c.id === cd.id);
    const action: Action = { type: 'toggleCondition', condition: cd.id };
    const d = dry(x, action);
    out.push(mk({
      id: `cond:${cd.id}`, group: 'Conditions', icon: active ? 'x' : 'warn', title: active ? `End ${cd.name.toLowerCase()}` : cd.name,
      detail: active ? `Active${active.endsAt !== null ? ` · ${formatRemaining(active.endsAt - s.clock.now)} left` : ''}` : 'Add condition',
      eyebrow: 'Condition', go: active ? 'Remove' : 'Add', disabled: reason(d),
      rows: [['Effect', cd.summary], ...also(d, 'condition')], keywords: `condition ${cd.name} ${cd.id} ${active ? 'remove end clear' : 'add apply'}`,
      run: g => { g.act(action); },
    }));
  }
  if (s.exhaustion < 6) {
    const up: Action = { type: 'setExhaustion', level: s.exhaustion + 1 };
    out.push(mk({
      id: 'exh:up', group: 'Conditions', icon: 'warn', title: `Exhaustion ${s.exhaustion} → ${s.exhaustion + 1}`, detail: EXHAUSTION[s.exhaustion + 1], eyebrow: 'Exhaustion',
      rows: [['Adds', EXHAUSTION[s.exhaustion + 1]], ...also(dry(x, up), 'condition')], go: 'Add a level', keywords: 'exhaustion tired fatigue level add',
      run: g => { g.act(up); },
    }));
  }
  if (s.exhaustion > 0) {
    const down: Action = { type: 'setExhaustion', level: s.exhaustion - 1 };
    out.push(mk({
      id: 'exh:down', group: 'Conditions', icon: 'check', title: `Exhaustion ${s.exhaustion} → ${s.exhaustion - 1}`, detail: 'Remove a level', eyebrow: 'Exhaustion',
      rows: [['Removes', EXHAUSTION[s.exhaustion]]], go: 'Remove a level', keywords: 'exhaustion tired fatigue level remove',
      run: g => { g.act(down); },
    }));
  }
  out.push(mk({
    id: 'cond:dialog', group: 'Conditions', icon: 'plus', title: 'Conditions…', detail: 'With a duration or source', eyebrow: 'Conditions', go: 'Open', main: true,
    keywords: 'condition add duration source exhaustion', run: g => g.open({ kind: 'condition' }),
  }));
  return out;
}

// ── Go to, settings, session ──────────────────────────────────────

function goTo(x: X): Command[] {
  const mod = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+';
  const out = SCREENS.map(sc => mk({
    id: `go:${sc.id}`, group: 'Go to', icon: sc.id === 'companion' && !x.def.cannon ? 'music' : sc.icon, title: sc.label(x.def), detail: `${mod}${sc.key}`,
    eyebrow: 'Screen', go: 'Open', main: true, keywords: `go open screen ${sc.id}`, run: (g: CommandHost) => g.go(sc.id),
  }));
  out.push(mk({
    id: 'go:library', group: 'Go to', icon: 'user', title: 'Saved games', detail: `${mod}8`, eyebrow: 'Screen', go: 'Open', main: true,
    rows: [['Effect', 'Start a separate game, resume a save, or manage backups']], keywords: 'go open library characters switch character campaign backup new game session',
    run: g => g.go('library'),
  }));
  return out;
}

function settings(x: X): Command[] {
  const st = x.settings;
  const out: Command[] = [];
  for (const [skin, title] of [['system', 'Theme: follow the system'], ['dark', 'Theme: dark'], ['light', 'Theme: light']] as const) {
    out.push(mk({
      id: `theme:${skin}`, group: 'Settings', icon: 'moon', title, detail: st.skin === skin ? 'Current' : '', eyebrow: 'Appearance', go: 'Use it',
      keywords: `theme skin appearance colour color mode ${skin}`, run: g => g.setSettings({ skin }),
    }));
  }
  out.push(mk({
    id: 'physical', group: 'Settings', icon: 'hand', title: st.physical ? 'Use digital dice' : 'Use physical dice', detail: st.physical ? 'Physical dice are on' : 'Digital dice are on',
    eyebrow: 'Dice', go: st.physical ? 'Turn off' : 'Turn on', rows: [['Effect', st.physical ? 'The app rolls for you again' : 'Every roll asks for the faces you rolled at the table']],
    keywords: 'physical real dice digital manual table', run: g => g.setSettings({ physical: !st.physical }),
  }));
  out.push(mk({
    id: 'keys', group: 'Settings', icon: 'enter', title: st.keys ? 'Turn off single-key shortcuts' : 'Turn on single-key shortcuts', detail: st.keys ? 'On' : 'Off',
    eyebrow: 'Keyboard', go: st.keys ? 'Turn off' : 'Turn on', rows: [['Keys', 'A, B, R, H, E, N, − and + on the board; ⌘ shortcuts always work']],
    keywords: 'keyboard shortcuts keys single voice speech hotkeys', run: g => g.setSettings({ keys: !st.keys }),
  }));
  out.push(mk({
    id: 'sidebar', group: 'Settings', icon: 'side', title: st.sidebar ? 'Hide the sidebar' : 'Show the sidebar', detail: '', eyebrow: 'Layout', go: st.sidebar ? 'Hide' : 'Show',
    keywords: 'sidebar navigation layout panel', run: g => g.setSettings({ sidebar: !st.sidebar }),
  }));
  out.push(mk({
    id: 'edit', group: 'Settings', icon: 'lock', title: x.edit ? 'Leave edit mode' : 'Edit mode', detail: x.edit ? 'Back to play rules' : 'Correct numbers directly',
    eyebrow: 'Mode', go: x.edit ? 'Leave' : 'Enter', rows: [['Effect', x.edit ? 'Numbers follow the rules again' : 'Click HP, slots and resources to correct them; play rules are off for edits']],
    keywords: 'edit mode correct fix numbers', run: g => g.toggleEdit(),
  }));
  out.push(mk({
    id: 'hud', group: 'Settings', icon: 'hud', title: x.hudOpen ? 'Close the compact HUD' : 'Open the compact HUD', detail: 'Always-on-top window', eyebrow: 'Window',
    go: x.hudOpen ? 'Close' : 'Open', disabled: x.desktop ? undefined : 'The compact HUD is a desktop-app window.',
    rows: [['Effect', 'A small window with HP, turn tokens, slots and quick input that stays above your map or call']],
    keywords: 'hud compact window overlay always on top mini', run: g => g.toggleHud(),
  }));
  out.push(mk({ id: 'export', group: 'Settings', icon: 'upload', title: 'Export a backup…', detail: 'Every character and journal', eyebrow: 'Data', go: 'Export', keywords: 'export backup save file data', run: g => { void g.exportToFile(); } }));
  out.push(mk({ id: 'import', group: 'Settings', icon: 'folder', title: 'Import a backup…', detail: 'Replaces what’s here', eyebrow: 'Data', go: 'Import', rows: [['Careful', 'A Field Guide backup replaces everything; an old-app export adds its characters']], keywords: 'import backup restore file data old app', run: g => { void g.importFromFile(); } }));
  out.push(mk({ id: 'backups', group: 'Settings', icon: 'folder', title: 'Backups…', detail: x.desktop ? 'Snapshots and restore' : 'Export, import, old data', eyebrow: 'Data', go: 'Open', main: true, keywords: 'backups snapshots restore data old browser app', run: g => g.open({ kind: 'backups' }) }));
  if (x.desktop) out.push(mk({ id: 'reveal', group: 'Settings', icon: 'folder', title: 'Show the data folder', detail: 'In Finder or Explorer', eyebrow: 'Data', go: 'Show', keywords: 'data folder files reveal finder explorer location', run: g => g.native?.store.reveal() }));
  return out;
}

function session(x: X): Command[] {
  const out: Command[] = [];
  const cur = x.session;
  for (const s of x.savedSessions ?? []) {
    out.push(mk({
      id: 'session:resume:' + s.n, group: 'Session', icon: 'play', main: true,
      title: 'Resume session ' + s.n + (s.title ? ' · ' + s.title : ''),
      detail: s.detail, eyebrow: 'Saved session', go: 'Resume', keywords: 'switch load continue saved game',
      rows: [['Saved stats', s.detail], ...(cur ? [['Save first', 'Session ' + cur.n] as Row] : [])],
      run: g => g.selectSession(s.n),
    }));
  }
  if (cur) {
    out.push(mk({
      id: 'session:end', group: 'Session', icon: 'check', title: `End session ${cur.n}`, detail: cur.title || 'Current session', eyebrow: 'Session', go: 'End session',
      rows: [['Effect', 'Saves this session and prepares a fresh board']], keywords: 'session end stop finish close game night',
      main: true, run: g => g.open({ kind: 'end-session' }),
    }));
    out.push(mk({
      id: 'session:new', group: 'Session', icon: 'plus', title: 'Start a new session', detail: `Saves session ${cur.n} · fresh stats`, eyebrow: 'Session', go: 'Start',
      keywords: 'session new start begin next game night', main: true, run: g => g.open({ kind: 'new-session' }),
    }));
  } else {
    out.push(mk({
      id: 'session:start', group: 'Session', icon: 'play', title: 'Start a session', detail: 'Start with fresh stats', eyebrow: 'Session', go: 'Start',
      keywords: 'session start begin new game night', main: true, run: g => g.open({ kind: 'new-session' }),
    }));
  }
  const j = x.journal;
  const n = cur?.n ?? j?.sessions.at(-1)?.n ?? null;
  if (j && j.entries.length) {
    out.push(mk({
      id: 'session:copy', group: 'Session', icon: 'scroll', title: 'Copy the session recap', detail: n !== null ? `Session ${n}` : 'Whole journal', eyebrow: 'Journal', go: 'Copy',
      keywords: 'recap copy summary session journal clipboard share',
      run: g => { void copyText(recapText(x.def.short, j, n)).then(ok => g.toast(ok ? 'Recap copied.' : 'Couldn’t copy the recap.', ok ? 'good' : 'bad', false, 2600)); },
    }));
  }
  if (x.canUndo) out.push(mk({ id: 'undo', group: 'Session', icon: 'undo', title: x.undoLabel ? `Undo: ${x.undoLabel}` : 'Undo', detail: '⌘Z', eyebrow: 'History', go: 'Undo', keywords: 'undo revert back mistake', run: g => g.undo() }));
  if (x.canRedo) out.push(mk({ id: 'redo', group: 'Session', icon: 'redo', title: 'Redo', detail: '⇧⌘Z', eyebrow: 'History', go: 'Redo', keywords: 'redo again', run: g => g.redo() }));
  return out;
}

// ── Public: the full list ─────────────────────────────────────────

const expand = (ctx: CommandContext): X => ({ ...ctx, n: nums(ctx.def), turn: turnLeft(ctx.def, ctx.state) });

/** Every command for the current character and state. */
export function commands(ctx: CommandContext): Command[] {
  const x = expand(ctx);
  return [...spells(x), ...attacks(x), ...actions(x), ...rolls(x), ...satchel(x), ...restAndTime(x), ...conditions(x), ...goTo(x), ...settings(x), ...session(x)];
}

// ── Quick syntax ──────────────────────────────────────────────────

const NOISE = /^(?:hp|dmg|damage|heal|healing|points?)$/i;

function quickEyebrow(x: X): string { return `Quick command · ${x.def.short}`; }

function damageCmd(x: X, amount: number, source?: string, crit = false): Command {
  const s = x.state;
  const action: Action = { type: 'damage', amount, ...(source ? { source } : {}), ...(crit ? { crit: true } : {}) };
  const d = dry(x, action);
  const after = d.state;
  const result = d.ok ? `${s.hp} → ${after.hp} HP${s.temp ? ` · temp ${s.temp} → ${after.temp}` : ''}` : '';
  const rows: Row[] = d.ok ? [['Result', result], ...(d.notice ? [['Then', d.notice] as Row] : []), ...also(d, null)] : [];
  if (s.hp === 0 && !crit && d.ok) rows.push(['Critical?', `Type −${amount} crit: a critical hit at 0 HP counts as two death save failures`]);
  return mk({
    id: 'quick:damage', group: 'Quick', icon: 'swords', title: `Take ${amount} damage${source ? ` from ${source}` : ''}${crit ? ' (critical)' : ''}`,
    detail: result, eyebrow: quickEyebrow(x), rows, go: 'Apply damage', disabled: reason(d), keywords: 'damage hurt',
    run: g => { g.act(action); },
  });
}

function healCmd(x: X, amount: number, source?: string): Command {
  const s = x.state;
  const action: Action = { type: 'heal', amount, ...(source ? { source } : {}) };
  const d = dry(x, action);
  const max = d.ok ? d.state.hp : s.hp;
  const result = d.ok ? `${s.hp} → ${max} HP` : '';
  return mk({
    id: 'quick:heal', group: 'Quick', icon: 'heart', title: `Heal ${amount} HP${source ? ` (${source})` : ''}`, detail: result, eyebrow: quickEyebrow(x),
    rows: d.ok ? [['Result', result], ...(d.notice ? [['Then', d.notice] as Row] : []), ['Note', 'Can’t go above your hit point maximum']] : [], go: 'Heal', disabled: reason(d),
    keywords: 'heal healing', run: g => { g.act(action); },
  });
}

function tempCmd(x: X, amount: number): Command {
  const action: Action = { type: 'gainTemp', amount };
  const d = dry(x, action);
  return mk({
    id: 'quick:temp', group: 'Quick', icon: 'shield', title: `Gain ${amount} temporary HP`, detail: d.ok ? `Temp ${x.state.temp} → ${d.state.temp}` : '', eyebrow: quickEyebrow(x),
    rows: d.ok ? [['Result', d.events[0]?.text ?? ''], ['Rule', 'Temporary HP don’t stack: you keep the higher amount']] : [], go: 'Gain', disabled: reason(d),
    keywords: 'temp temporary', run: g => { g.act(action); },
  });
}

function diceCmd(x: X, spec: string, label: string | null, mode: RollMode | null): Command {
  const isD20 = isD20Spec(spec);
  const m: RollMode = mode ?? (isD20 ? x.rollMode : 'normal');
  const avg = average(spec);
  const rows: Row[] = [['Dice', spec]];
  if (avg !== null) rows.push(['Average', String(Math.floor(avg))]);
  if (isD20) rows.push(['Mode', m === 'normal' ? 'Normal' : cap(m)]);
  const resetTray = isD20 && !mode && x.rollMode !== 'normal';
  return mk({
    id: 'quick:dice', group: 'Quick', icon: 'dice', title: `Roll ${spec}${label ? ` for ${label}` : ''}`, detail: m !== 'normal' && isD20 ? m : '', eyebrow: quickEyebrow(x),
    rows, go: 'Roll', keywords: 'roll dice',
    run: g => { g.roll({ label: label ?? spec, spec, mode: m }); if (resetTray) g.rollMode.set('normal'); },
  });
}

function placeholder(x: X, title: string, icon: string, why: string): Command {
  return mk({ id: `quick:hint:${title}`, group: 'Quick', icon, title, detail: why, eyebrow: quickEyebrow(x), go: 'Run', disabled: why, run: () => undefined });
}

/** True when the text is nothing but durations ("1 h 30 min", "10 rounds"). */
function durationOnly(text: string): boolean {
  return parseDuration(text) !== null
    && text.replace(/(\d+(?:\.\d+)?)\s*(rounds?|rnds?|r|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)\b/gi, '').replace(/\band\b|,/gi, '').trim() === '';
}

/**
 * Commands parsed from the quick syntax: −12 damage, +7 heal, t8 / temp 8,
 * 2d6+3, adv / dis, ds, +1h / wait 10 min, a bare number, hp 30 (correction).
 */
export function quick(ctx: CommandContext, raw: string): Command[] {
  const x = expand(ctx);
  const t = raw.trim().replace(/[−–]/g, '-').replace(/\s+/g, ' ');
  if (!t) return [];
  const lower = t.toLowerCase();
  let m: RegExpExecArray | null;

  const note = /^note(?:\s+(.+))?$/i.exec(raw.trim());
  if (note) {
    const text = note[1]?.trim();
    if (!text) return [placeholder(x, 'Log a journal note', 'scroll', 'Type note followed by a clue or name')];
    return [mk({
      id: 'quick:note', group: 'Quick', icon: 'scroll', title: 'Log to journal', detail: text,
      eyebrow: quickEyebrow(x), rows: [['Note', text]], go: 'Log note', keywords: 'note',
      disabled: text.length > 500 ? 'Keep the note to 500 characters.' : undefined,
      run: g => g.logNote(text),
    })];
  }

  if (t === '-') return [placeholder(x, 'Take damage', 'swords', 'Type the amount, e.g. -12')];
  if (t === '+') return [placeholder(x, 'Heal', 'heart', 'Type the amount, e.g. +7, or a time like +1h')];

  // Time: "+1h", "wait 10 min", "advance 2 hours", or a bare duration.
  if ((m = /^(?:\+|wait|advance|skip|pass|after)\s*(.+)$/i.exec(t)) && durationOnly(m[1])) {
    const secs = parseDuration(m[1])!;
    return [waitCmd(x, secs, `Wait ${formatDuration(secs)}`, 'quick:wait')].map(c => ({ ...c, group: 'Quick' as const, eyebrow: quickEyebrow(x) }));
  }

  // Damage: "-12", "-12 crit", "-12 goblin boss"
  if ((m = /^-\s*(\d+)(?:\s+(.*))?$/.exec(t))) {
    let rest = (m[2] ?? '').trim();
    const crit = /\b(?:crit|critical)\b/i.test(rest);
    rest = rest.replace(/\b(?:crit|critical)\b/gi, '').replace(/^(?:from|by)\s+/i, '').trim();
    if (NOISE.test(rest)) rest = '';
    return [damageCmd(x, Number(m[1]), rest || undefined, crit)];
  }

  // Temporary HP: "t8", "temp 8", "+8 temp", "8 thp"
  if ((m = /^(?:t|temp|thp|temporary)\s*(\d+)(?:\s*hp)?$/i.exec(t)) || (m = /^\+?\s*(\d+)\s*(?:t|temp|thp|temporary)(?:\s*hp)?$/i.exec(t))) {
    return [tempCmd(x, Number(m[1]))];
  }

  // Heal: "+7", "+7 potion"
  if ((m = /^\+\s*(\d+)(?:\s+(.*))?$/.exec(t))) {
    let rest = (m[2] ?? '').trim();
    if (NOISE.test(rest)) rest = '';
    return [healCmd(x, Number(m[1]), rest || undefined)];
  }

  // Roll mode
  if (/^(?:adv|advantage)$/.test(lower)) return [{ ...modeCmd(x, 'advantage'), group: 'Quick', eyebrow: quickEyebrow(x) }];
  if (/^(?:dis|disadv|disadvantage)$/.test(lower)) return [{ ...modeCmd(x, 'disadvantage'), group: 'Quick', eyebrow: quickEyebrow(x) }];
  if (/^(?:normal|flat)$/.test(lower)) return [{ ...modeCmd(x, 'normal'), group: 'Quick', eyebrow: quickEyebrow(x) }];

  // Death save
  if (/^(?:ds|dsave|death ?save|death)$/.test(lower)) {
    const d = dry(x, { type: 'deathSave', natural: 10 });
    return [mk({
      id: 'roll:death', group: 'Quick', icon: 'heart', title: 'Roll a death save', detail: `${x.state.death.s} ✓ / ${x.state.death.f} ✗`, eyebrow: quickEyebrow(x),
      rows: [['Rule', '10 or higher succeeds; a natural 1 counts twice; a natural 20 brings you back with 1 HP']], go: 'Roll', disabled: reason(d),
      keywords: 'death save', run: g => g.rollDeathSave(),
    })];
  }

  // Dice: "2d6+3", "d20+5 adv", "roll 1d8 fire"
  const diceText = lower.replace(/^(?:r|roll)\s+/, '');
  if ((m = /^(\d*d\d+(?:\s*[+-]\s*(?:\d*d\d+|\d+))*)(?:\s+(.+))?$/i.exec(diceText))) {
    const spec = m[1].replace(/\s+/g, '');
    if (parseSpec(spec)) {
      const restRaw = (m[2] ?? '').trim();
      const mode: RollMode | null = /^(?:adv|advantage)$/.test(restRaw) ? 'advantage' : /^(?:dis|disadv|disadvantage)$/.test(restRaw) ? 'disadvantage' : null;
      const label = mode ? null : t.replace(/^(?:r|roll)\s+/i, '').slice(m[1].length).trim() || null;
      return [diceCmd(x, spec, label, mode)];
    }
  }

  // Initiative: "init 17"
  if ((m = /^(?:init|initiative)\s+(-?\d+)$/i.exec(t))) {
    const action: Action = { type: 'setInitiative', value: Number(m[1]) };
    const d = dry(x, action);
    return [mk({ id: 'quick:init', group: 'Quick', icon: 'swords', title: `Initiative ${m[1]}`, detail: 'Record it', eyebrow: quickEyebrow(x), go: 'Record', disabled: reason(d), keywords: 'initiative', run: g => { g.act(action); } })];
  }

  // Correction: "hp 30"
  if ((m = /^hp\s*=?\s*(\d+)$/i.exec(t))) {
    const action: Action = { type: 'edit', field: 'hp', value: Number(m[1]) };
    const d = dry(x, action);
    return [mk({
      id: 'quick:sethp', group: 'Quick', icon: 'lock', title: `Set HP to ${m[1]}`, detail: `${x.state.hp} → ${d.state.hp} HP`, eyebrow: `${quickEyebrow(x)} · correction`,
      rows: [['Effect', 'A direct correction: no damage rules, no concentration save'], ...also(d, 'edit')], go: 'Correct HP', disabled: reason(d), keywords: 'hp set correct',
      run: g => { g.act(action, { label: `HP set to ${m![1]}` }); },
    })];
  }

  // Bare number: offer damage, heal, temp (and initiative in combat)
  if ((m = /^(\d+)$/.exec(t))) {
    const v = Number(m[1]);
    const out = [damageCmd(x, v), healCmd(x, v), tempCmd(x, v)];
    if (x.state.combat && x.state.combat.initiative === null) {
      const action: Action = { type: 'setInitiative', value: v };
      out.push(mk({ id: 'quick:init', group: 'Quick', icon: 'swords', title: `Initiative ${v}`, detail: 'Record it', eyebrow: quickEyebrow(x), go: 'Record', keywords: 'initiative', run: g => { g.act(action); } }));
    }
    return out;
  }
  return [];
}

// ── Search and ranking ────────────────────────────────────────────

const COMBAT_ORDER: Group[] = ['Quick', 'Recent', 'Actions', 'Spells', 'Attacks', 'Rolls', 'Satchel', 'Conditions', 'Rest & time', 'Session', 'Go to', 'Settings'];
const CALM_ORDER: Group[] = ['Quick', 'Recent', 'Rolls', 'Spells', 'Rest & time', 'Satchel', 'Actions', 'Attacks', 'Conditions', 'Session', 'Go to', 'Settings'];

const norm = (t: string) => t.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9+\-]+/g, ' ').trim();
const VERB = /^(?:cast|roll|attack|draw|stow|drop|go to|end)\s+/;

/** Match score for a query (0 = no match). Every token must match somewhere. */
export function score(c: Command, query: string): number {
  const tokens = norm(query).split(' ').filter(Boolean);
  if (!tokens.length) return 0;
  const title = norm(c.title);
  const name = title.replace(VERB, '');
  const words = title.split(' ');
  const extra = norm(`${c.keywords} ${c.group} ${c.detail} ${c.eyebrow}`).split(' ');
  let total = 0;
  for (const [i, t] of tokens.entries()) {
    let s = 0;
    if (words.includes(t)) s = 120;
    else if (i === 0 && (name.startsWith(t) || title.startsWith(t))) s = 100;
    else if (words.some(w => w.startsWith(t))) s = 60;
    else if (title.includes(t)) s = 30;
    else if (extra.some(w => w.startsWith(t))) s = 20;
    if (!s) return 0;
    total += s;
  }
  if (name === tokens.join(' ') || title === tokens.join(' ')) total += 50;
  return total;
}

/**
 * Rank commands for a query: quick-syntax commands first, then matches
 * grouped (groups ordered by their best match), recent commands boosted.
 * An empty query lists recent commands, then everything in context order.
 */
export function rank(all: Command[], ctx: CommandContext, query: string, recent: readonly string[] = [], limit = 60): Command[] {
  const order = ctx.state.combat ? COMBAT_ORDER : CALM_ORDER;
  const groupIndex = (g: Group) => { const i = order.indexOf(g); return i < 0 ? 99 : i; };
  const q = query.trim();
  if (!q) {
    const rec = recent.map(id => all.find(c => c.id === id && !c.disabled)).filter((c): c is Command => !!c).slice(0, 5);
    const ids = new Set(rec.map(c => c.id));
    const rest = all.filter(c => !ids.has(c.id))
      .map((c, i) => ({ c, i }))
      .sort((a, b) => groupIndex(a.c.group) - groupIndex(b.c.group) || Number(!!a.c.disabled) - Number(!!b.c.disabled) || a.i - b.i)
      .map(e => e.c);
    return [...rec.map(c => ({ ...c, group: 'Recent' as const })), ...rest].slice(0, Math.max(limit, 400));
  }
  const quickCmds = quick(ctx, q);
  if (/^note(?:\s|$)/i.test(q)) return quickCmds;
  let pool = all;
  let text = q;
  const rm = /^(?:r|roll)\s+(.+)$/i.exec(q);
  if (rm && !quickCmds.length) { pool = all.filter(c => c.group === 'Rolls'); text = rm[1]; }
  const seen = new Set(quickCmds.map(c => c.id));
  const hits = pool
    .filter(c => !seen.has(c.id))
    .map((c, i) => {
      let s = score(c, text);
      if (s > 0) {
        s += c.bias ?? 0;
        const r = recent.indexOf(c.id);
        if (r >= 0) s += Math.max(5, 30 - r * 3);
        if (c.disabled) s -= 25;
      }
      return { c, s, i };
    })
    .filter(h => h.s > 0);
  const best = new Map<Group, number>();
  for (const h of hits) best.set(h.c.group, Math.max(best.get(h.c.group) ?? -Infinity, h.s));
  hits.sort((a, b) => (best.get(b.c.group)! - best.get(a.c.group)!) || groupIndex(a.c.group) - groupIndex(b.c.group) || b.s - a.s || a.i - b.i);
  return [...quickCmds, ...hits.map(h => h.c)].slice(0, limit);
}

/** Convenience for tests and the HUD: build and rank in one call. */
export function find(ctx: CommandContext, query: string, recent: readonly string[] = [], limit = 60): Command[] {
  return rank(commands(ctx), ctx, query, recent, limit);
}

/** Keep a most-recent-first list of command ids (mutates and returns it). */
export function remember(list: string[], id: string, max = 12): string[] {
  const i = list.indexOf(id);
  if (i >= 0) list.splice(i, 1);
  list.unshift(id);
  if (list.length > max) list.length = max;
  return list;
}

/** Commands the HUD window can run (nothing that needs the main window's overlays or screens). */
export const hudSafe = (c: Command) => !c.main;
