/**
 * Mutable play state for one character, stored as plain JSON.
 * Everything here is validated on load: saves are untrusted input.
 */
import { ABILITIES, Ability, CLOCK_START, Condition, CONDITIONS } from './core';
import { CharacterDef, ITEM_TAGS, InventoryItem, ItemTag } from './defs';
import { normalize } from './normalize';

export type EffectTag = 'shield' | 'dodge' | 'help' | 'inspiration-given' | 'performance' | 'spell' | 'custom';

/** Which d20 rolls an effect changes. */
export type ModRoll = 'attack' | 'ranged-attack' | 'save' | 'check' | 'death' | 'initiative';
export const MOD_ROLLS: readonly ModRoll[] = ['attack', 'ranged-attack', 'save', 'check', 'death', 'initiative'];

/**
 * What an effect does to your numbers while it lasts: Bless (+1d4 attacks and saves), Bane (−1d4),
 * Shield of Faith (+2 AC), Haste (+2 AC, speed ×2, advantage on DEX saves), Slow, Longstrider, a resistance potion.
 */
export interface EffectMods {
  ac?: number;
  /** A die or flat bonus added to these rolls: '1d4', '-1d4', '2'. */
  dice?: { on: ModRoll[]; add: string }[];
  adv?: ModRoll[];
  dis?: ModRoll[];
  /** Advantage or disadvantage only on saves of these abilities (Haste: DEX). */
  advSaves?: Ability[];
  disSaves?: Ability[];
  speed?: { set?: number; mult?: number; add?: number };
  /** Damage types resisted ('all' for every type). */
  resist?: string[];
  /** Conditions you can't be given while it lasts (Heroism: frightened). */
  immune?: Condition[];
  /** You can't speak: no verbal components (Silence, a gag). */
  silenced?: boolean;
}

export interface Effect {
  id: string;
  name: string;
  tag: EffectTag;
  startedAt: number;
  /** Game time the effect ends; null = until removed. */
  endsAt: number | null;
  /** Also ends at the start or end of your next turn. */
  until?: 'start-of-turn' | 'end-of-turn';
  /** AC bonus while active. */
  ac?: number;
  mods?: EffectMods;
  note?: string;
}

/** A turn boundary: "until the start of your next turn" or "until the end of your next turn". */
export interface TurnBound { boundary: 'start' | 'end'; turns: number }

export interface ActiveCondition {
  id: Condition;
  /** Game time it ends; null = until removed. */
  endsAt: number | null;
  /** What imposed it — spell-linked conditions end with the spell. */
  source?: string;
  /** Also ends at one of your turn boundaries (counted down; 1 = the next one). */
  until?: TurnBound;
  /** A save to end it, repeated at the start or end of each of your turns (Hold Person, fear). */
  save?: { ability: Ability; dc: number; when: 'start' | 'end'; magic?: boolean };
  /** Ends early when you take damage (Sleep), attack, or cast a spell (Invisibility). */
  endsOn?: ('damage' | 'attack' | 'cast')[];
}

export interface Concentration {
  spell: string;
  slot: number;
  startedAt: number;
  endsAt: number | null;
  target: 'self' | 'other' | null;
  /** Holding a readied spell. */
  readied?: boolean;
}

export interface SpellCastRecord { level: number; time: 'action' | 'bonus' | 'reaction' | 'minute' }

export interface CombatState {
  /** 0 until your first turn starts. */
  round: number;
  startedAt: number;
  turn: boolean;
  surprised: boolean;
  action: boolean;
  bonus: boolean;
  reaction: boolean;
  /** One free object interaction per turn. */
  object: boolean;
  /** House rule: free draw / free stow. */
  draw: boolean;
  stow: boolean;
  /** Feet of movement spent this turn. */
  move: number;
  dash: boolean;
  disengage: boolean;
  /** Spells cast during your own turn, for the bonus-action spell rule. */
  spells: SpellCastRecord[];
  lastAction: string | null;
  lastBonus: string | null;
  /** What the reaction was spent on this round. */
  lastReaction: string | null;
  companionMoved: boolean;
  /** A death save is due this turn. */
  deathSaveDue: boolean;
  initiative: number | null;
  /** A hostile creature is within 5 ft of you: ranged attacks have disadvantage (PHB p.195). */
  engaged: boolean;
  /** Attacks left in the current Attack action (Extra Attack), 0 when none is open. */
  attacks: number;
  /** A loading weapon fired during this action: one shot per action (PHB p.147). */
  loadingShot: boolean;
  /** The Attack action this turn was made with a light melee weapon (two-weapon fighting, PHB p.195). */
  lightAttack: boolean;
  /** An extra action was granted this turn (Action Surge). */
  surged: boolean;
}

export interface CannonState {
  form: 'ballista' | 'flame' | 'protector';
  size: 'small' | 'tiny';
  /** Built with legs: it can walk or climb when activated. */
  legs: boolean;
  hp: number;
  temp: number;
  createdAt: number;
  endsAt: number;
  inRange: boolean;
}

export interface Readied {
  trigger: string;
  response: string;
  attack: boolean;
  /** The attack (by id) a readied attack makes, so releasing it checks the weapon and spends ammunition. */
  weapon?: string;
  spell: string | null;
  at: number;
}

export interface RestState {
  kind: 'short';
  startedAt: number;
  /** Song of Rest die, if someone performs. */
  song: string | null;
  songUsed: boolean;
  spent: number;
  healed: number;
}

export interface CharacterState {
  v: 1;
  id: string;
  hp: number;
  temp: number;
  /** What granted the current temporary HP (some are lost when their spell ends). */
  tempSource: string | null;
  hitDice: number;
  death: { s: number; f: number; stable: boolean; dead: boolean; wakesAt: number | null };
  exhaustion: number;
  conditions: ActiveCondition[];
  /** PHB "Inspiration" from the DM (advantage on one roll). */
  inspiration: boolean;
  slots: number[];
  resources: Record<string, number>;
  ammoFired: Record<string, number>;
  prepared: string[];
  conc: Concentration | null;
  /** Pending concentration saves (DCs), oldest first. */
  concSaves: number[];
  /** Pending saves to end a condition, from its repeat save at a turn boundary. */
  /** `magic`: the save is against a spell or other magic (Gnome Cunning gives advantage). */
  conditionSaves: { condition: Condition; ability: Ability; dc: number; magic?: boolean }[];
  /** Hit point maximum reduction (life drain) until a long rest. */
  hpMaxReduction: number;
  /** Cover you're behind: +2 (half) or +5 (three-quarters) to AC and DEX saves (PHB p.196). */
  cover: 'half' | 'three-quarters' | null;
  /** Hand items lying where you dropped or threw them: picking one up takes an interaction. */
  dropped: string[];
  effects: Effect[];
  clock: { now: number; lastLongRest: number | null; lastLongRestEnd: number | null };
  rest: RestState | null;
  combat: CombatState | null;
  hands: { left: string | null; right: string | null };
  inventory: InventoryItem[];
  cannon: CannonState | null;
  tinkered: { id: string; text: string; at: number }[];
  hidden: boolean;
  grappling: { target: string; dragging: boolean } | null;
  readied: Readied | null;
  sanity: number | null;
  notes: string;
  /** Monotonic counter for ids, so replays are deterministic. */
  seq: number;
}

export const STATE_VERSION = 1;

export function freshCombat(now: number, surprised = false): CombatState {
  return {
    round: 0, startedAt: now, turn: false, surprised,
    action: false, bonus: false, reaction: surprised, object: false, draw: false, stow: false,
    move: 0, dash: false, disengage: false, spells: [], lastAction: null, lastBonus: null, lastReaction: null,
    companionMoved: false, deathSaveDue: false, initiative: null,
    engaged: false, attacks: 0, loadingShot: false, lightAttack: false, surged: false,
  };
}

export function fresh(def: CharacterDef, sanityMax: number | null = null): CharacterState {
  return {
    v: 1,
    id: def.id,
    hp: def.hpMax,
    temp: 0,
    tempSource: null,
    hitDice: def.level,
    death: { s: 0, f: 0, stable: false, dead: false, wakesAt: null },
    exhaustion: 0,
    conditions: [],
    inspiration: false,
    slots: [...def.spellcasting.slots],
    resources: Object.fromEntries(def.resources.map(r => [r.id, r.max])),
    ammoFired: {},
    prepared: [...def.defaultPrepared],
    conc: null,
    concSaves: [],
    conditionSaves: [],
    hpMaxReduction: 0,
    cover: null,
    dropped: [],
    effects: [],
    clock: { now: CLOCK_START, lastLongRest: null, lastLongRestEnd: null },
    rest: null,
    combat: null,
    hands: { ...def.startHands },
    inventory: def.inventory.map(i => ({ ...i })),
    cannon: null,
    tinkered: [],
    hidden: false,
    grappling: null,
    readied: null,
    sanity: def.houseRules.sanity ? sanityMax : null,
    notes: '',
    seq: 1,
  };
}

// ── Validation ──────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const int = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
};
const num = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
};
const str = (v: unknown, max: number): string | null => typeof v === 'string' ? v.slice(0, max) : null;
const bool = (v: unknown, fallback = false): boolean => typeof v === 'boolean' ? v : fallback;
const time = (v: unknown, fallback: number | null): number | null => v === null ? null : (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback);
const CONDITION_IDS = new Set<string>(CONDITIONS.map(c => c.id));
const EFFECT_TAGS = new Set<string>(['shield', 'dodge', 'help', 'inspiration-given', 'performance', 'spell', 'custom']);
const MAX_T = 1e10;
const ABILITY_IDS = new Set<string>(ABILITIES.map(a => a.id));
const MOD_ROLL_IDS = new Set<string>(MOD_ROLLS);
const strList = (v: unknown, max: number, len = 40): string[] => Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string').map(x => x.slice(0, len)))].slice(0, max) : [];

/** Validate an effect's modifiers; anything unknown is dropped. */
export function validMods(v: unknown): EffectMods | undefined {
  if (!isObj(v)) return undefined;
  const out: EffectMods = {};
  if (typeof v['ac'] === 'number' && Number.isFinite(v['ac']) && v['ac'] !== 0) out.ac = Math.max(-10, Math.min(10, Math.trunc(v['ac'])));
  const rolls = (x: unknown) => strList(x, 6).filter(r => MOD_ROLL_IDS.has(r)) as ModRoll[];
  if (Array.isArray(v['dice'])) {
    const dice = v['dice'].flatMap(d => isObj(d) && typeof d['add'] === 'string' && /^[+-]?(?:\d{1,2}d\d{1,3}|\d{1,2})$/.test(d['add'].trim()) && rolls(d['on']).length
      ? [{ on: rolls(d['on']), add: d['add'].trim() }] : []).slice(0, 6);
    if (dice.length) out.dice = dice;
  }
  const adv = rolls(v['adv']), dis = rolls(v['dis']);
  if (adv.length) out.adv = adv;
  if (dis.length) out.dis = dis;
  const abil = (x: unknown) => strList(x, 6).filter(a => ABILITY_IDS.has(a)) as Ability[];
  if (abil(v['advSaves']).length) out.advSaves = abil(v['advSaves']);
  if (abil(v['disSaves']).length) out.disSaves = abil(v['disSaves']);
  if (isObj(v['speed'])) {
    const sp: NonNullable<EffectMods['speed']> = {};
    const n = (x: unknown, lo: number, hi: number) => typeof x === 'number' && Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : undefined;
    const set = n(v['speed']['set'], 0, 300), mult = n(v['speed']['mult'], 0, 4), add = n(v['speed']['add'], -120, 120);
    if (set !== undefined) sp.set = Math.floor(set);
    if (mult !== undefined) sp.mult = mult;
    if (add !== undefined) sp.add = Math.trunc(add);
    if (Object.keys(sp).length) out.speed = sp;
  }
  const resist = strList(v['resist'], 14, 20);
  if (resist.length) out.resist = resist;
  const immune = strList(v['immune'], 15).filter(c => CONDITION_IDS.has(c)) as Condition[];
  if (immune.length) out.immune = immune;
  if (v['silenced'] === true) out.silenced = true;
  return Object.keys(out).length ? out : undefined;
}

export function validInventory(v: unknown, fallback: InventoryItem[]): InventoryItem[] {
  if (!Array.isArray(v)) return fallback.map(i => ({ ...i }));
  const seen = new Set<string>();
  // Cap first: a huge backup must not cost time per entry beyond what's kept.
  return v.slice(0, 1000).flatMap((raw, i) => {
    if (!isObj(raw)) return [];
    const name = (str(raw['name'], 100) ?? '').trim();
    if (!name) return [];
    const base = (str(raw['id'], 120) ?? '') || `item-${i}`;
    let id = base;
    for (let n = 2; seen.has(id); n++) id = `${base}-${n}`;
    seen.add(id);
    const tags = Array.isArray(raw['tags']) ? [...new Set(raw['tags'].filter((t): t is ItemTag => typeof t === 'string' && (ITEM_TAGS as readonly string[]).includes(t)))] : null;
    return [{ id, name, quantity: int(raw['quantity'], 0, 9999, 1), notes: (str(raw['notes'], 500) ?? '').trim(), ...(tags ? { tags } : {}) }];
  }).slice(0, 300);
}

/** Restore a saved state for `def`, clamping every field. Unknown or broken input yields a fresh character. */
export function restore(def: CharacterDef, raw: unknown, sanityMax: number | null = null): CharacterState {
  const base = fresh(def, sanityMax);
  if (!isObj(raw) || raw['v'] !== 1) return base;
  // Another character's save is not this one's.
  if (typeof raw['id'] === 'string' && raw['id'] !== def.id) return base;
  const r = raw;
  const handIds = new Set(def.handItems.map(h => h.id));
  const spellNames = new Set(def.spells.map(s => s.name));
  const s: CharacterState = { ...base };
  s.hp = int(r['hp'], 0, def.hpMax, base.hp);
  s.temp = int(r['temp'], 0, 999, 0);
  s.tempSource = s.temp > 0 && typeof r['tempSource'] === 'string' ? r['tempSource'].slice(0, 60) : null;
  s.hitDice = int(r['hitDice'], 0, def.level, def.level);
  const d = isObj(r['death']) ? r['death'] : {};
  s.death = { s: int(d['s'], 0, 3, 0), f: int(d['f'], 0, 3, 0), stable: bool(d['stable']), dead: bool(d['dead']), wakesAt: time(d['wakesAt'], null) };
  s.exhaustion = int(r['exhaustion'], 0, 6, 0);
  s.conditions = Array.isArray(r['conditions']) ? r['conditions'].flatMap(c => {
    if (!isObj(c) || !CONDITION_IDS.has(c['id'] as string)) return [];
    const out: ActiveCondition = { id: c['id'] as Condition, endsAt: time(c['endsAt'], null), ...(typeof c['source'] === 'string' ? { source: c['source'].slice(0, 100) } : {}) };
    const u = c['until'];
    if (isObj(u) && (u['boundary'] === 'start' || u['boundary'] === 'end')) out.until = { boundary: u['boundary'], turns: int(u['turns'], 1, 100, 1) };
    const sv = c['save'];
    if (isObj(sv) && ABILITY_IDS.has(sv['ability'] as string) && (sv['when'] === 'start' || sv['when'] === 'end')) out.save = { ability: sv['ability'] as Ability, dc: int(sv['dc'], 1, 40, 10), when: sv['when'], ...(sv['magic'] === true ? { magic: true } : {}) };
    const on = strList(c['endsOn'], 3).filter(x => x === 'damage' || x === 'attack' || x === 'cast') as NonNullable<ActiveCondition['endsOn']>;
    if (on.length) out.endsOn = on;
    return [out];
  }).filter((c, i, all) => all.findIndex(x => x.id === c.id) === i) : [];
  s.conditionSaves = Array.isArray(r['conditionSaves']) ? r['conditionSaves'].flatMap(x => isObj(x) && CONDITION_IDS.has(x['condition'] as string) && ABILITY_IDS.has(x['ability'] as string)
    && s.conditions.some(c => c.id === x['condition']) ? [{ condition: x['condition'] as Condition, ability: x['ability'] as Ability, dc: int(x['dc'], 1, 40, 10), ...(x['magic'] === true ? { magic: true } : {}) }] : []).slice(0, 10) : [];
  s.hpMaxReduction = int(r['hpMaxReduction'], 0, def.hpMax, 0);
  s.cover = r['cover'] === 'half' || r['cover'] === 'three-quarters' ? r['cover'] : null;
  s.inspiration = bool(r['inspiration']);
  s.slots = def.spellcasting.slots.map((max, i) => int(Array.isArray(r['slots']) ? r['slots'][i] : undefined, 0, max, max));
  const res = isObj(r['resources']) ? r['resources'] : {};
  s.resources = Object.fromEntries(def.resources.map(x => [x.id, int(res[x.id], 0, x.max, x.max)]));
  const fired = isObj(r['ammoFired']) ? r['ammoFired'] : {};
  s.ammoFired = Object.fromEntries(def.resources.filter(x => x.ammo).flatMap(x => fired[x.id] === undefined ? [] : [[x.id, int(fired[x.id], 0, 9999, 0)]]));
  if (def.spellcasting.kind === 'prepared') {
    const allowed = def.spells.filter(x => x.level > 0 && !x.always).map(x => x.name);
    const list = Array.isArray(r['prepared']) ? r['prepared'].filter((n): n is string => typeof n === 'string' && allowed.includes(n)) : base.prepared;
    s.prepared = [...new Set(list)].slice(0, def.spellcasting.preparedMax ?? 99);
  } else s.prepared = [];
  if (isObj(r['conc']) && typeof r['conc']['spell'] === 'string' && spellNames.has(r['conc']['spell'])) {
    const c = r['conc'];
    s.conc = {
      spell: c['spell'] as string, slot: int(c['slot'], 0, 9, 0), startedAt: time(c['startedAt'], 0) ?? 0, endsAt: time(c['endsAt'], null),
      target: c['target'] === 'self' || c['target'] === 'other' ? c['target'] : null, ...(c['readied'] === true ? { readied: true } : {}),
    };
  }
  s.concSaves = s.conc && Array.isArray(r['concSaves']) ? r['concSaves'].filter((n): n is number => typeof n === 'number' && Number.isFinite(n)).map(n => Math.max(10, Math.floor(n))).slice(0, 20) : [];
  s.effects = Array.isArray(r['effects']) ? r['effects'].flatMap((e, i) => {
    if (!isObj(e)) return [];
    const name = (str(e['name'], 120) ?? '').trim();
    if (!name) return [];
    const tag = EFFECT_TAGS.has(e['tag'] as string) ? e['tag'] as Effect['tag'] : 'custom';
    const out: Effect = { id: (str(e['id'], 60) ?? '') || `fx-${i}`, name, tag, startedAt: time(e['startedAt'], 0) ?? 0, endsAt: time(e['endsAt'], null) };
    if (e['until'] === 'start-of-turn' || e['until'] === 'end-of-turn') out.until = e['until'];
    if (typeof e['ac'] === 'number' && Number.isFinite(e['ac'])) out.ac = Math.max(-10, Math.min(10, Math.floor(e['ac'])));
    if (typeof e['note'] === 'string') out.note = e['note'].slice(0, 300);
    const mods = validMods(e['mods']);
    if (mods) out.mods = mods;
    return [out];
  }).slice(0, 100) : [];
  const clock = isObj(r['clock']) ? r['clock'] : {};
  s.clock = { now: int(clock['now'], 0, MAX_T, base.clock.now), lastLongRest: time(clock['lastLongRest'], null), lastLongRestEnd: time(clock['lastLongRestEnd'], null) };
  if (isObj(r['rest']) && r['rest']['kind'] === 'short') {
    const x = r['rest'];
    s.rest = { kind: 'short', startedAt: time(x['startedAt'], s.clock.now) ?? s.clock.now, song: typeof x['song'] === 'string' && /^d\d+$/.test(x['song']) ? x['song'] : null, songUsed: bool(x['songUsed']), spent: int(x['spent'], 0, 99, 0), healed: int(x['healed'], 0, 9999, 0) };
  }
  if (isObj(r['combat'])) {
    const c = r['combat'];
    const fc = freshCombat(int(c['startedAt'], 0, MAX_T, s.clock.now), bool(c['surprised']));
    s.combat = {
      ...fc,
      round: int(c['round'], 0, 10000, 0), turn: bool(c['turn']),
      action: bool(c['action']), bonus: bool(c['bonus']), reaction: bool(c['reaction']),
      object: bool(c['object']), draw: bool(c['draw']), stow: bool(c['stow']),
      move: num(c['move'], 0, 1000, 0), dash: bool(c['dash']), disengage: bool(c['disengage']),
      spells: Array.isArray(c['spells']) ? c['spells'].flatMap(x => isObj(x) && typeof x['level'] === 'number' && ['action', 'bonus', 'reaction', 'minute'].includes(x['time'] as string) ? [{ level: int(x['level'], 0, 9, 0), time: x['time'] as SpellCastRecord['time'] }] : []).slice(0, 10) : [],
      lastAction: str(c['lastAction'], 160), lastBonus: str(c['lastBonus'], 160), lastReaction: str(c['lastReaction'], 160),
      companionMoved: bool(c['companionMoved']), deathSaveDue: bool(c['deathSaveDue']),
      engaged: bool(c['engaged']), attacks: int(c['attacks'], 0, 8, 0), loadingShot: bool(c['loadingShot']), lightAttack: bool(c['lightAttack']), surged: bool(c['surged']),
      initiative: typeof c['initiative'] === 'number' && Number.isFinite(c['initiative']) ? Math.floor(c['initiative']) : null,
    };
  }
  const hands = isObj(r['hands']) ? r['hands'] : {};
  s.inventory = validInventory(r['inventory'], def.inventory);
  s.hands = { left: typeof hands['left'] === 'string' && handIds.has(hands['left']) ? hands['left'] : (hands['left'] === null ? null : base.hands.left), right: typeof hands['right'] === 'string' && handIds.has(hands['right']) ? hands['right'] : (hands['right'] === null ? null : base.hands.right) };
  // Custom inventory items can be held too.
  for (const side of ['left', 'right'] as const) {
    const h = hands[side];
    if (typeof h === 'string' && h.startsWith('inventory:') && s.inventory.some(i => `inventory:${i.id}` === h)) s.hands[side] = h;
  }
  s.dropped = strList(r['dropped'], 20, 140).filter(id => (handIds.has(id) || (id.startsWith('inventory:') && s.inventory.some(i => `inventory:${i.id}` === id))) && s.hands.left !== id && s.hands.right !== id);
  if (def.cannon && isObj(r['cannon'])) {
    const c = r['cannon'];
    const max = def.cannon.hpPerLevel * def.level;
    if (['ballista', 'flame', 'protector'].includes(c['form'] as string)) {
      s.cannon = {
        form: c['form'] as CannonState['form'], size: c['size'] === 'tiny' ? 'tiny' : 'small', legs: bool(c['legs'], true),
        hp: int(c['hp'], 1, max, max), temp: int(c['temp'], 0, 999, 0),
        createdAt: time(c['createdAt'], s.clock.now) ?? s.clock.now,
        // The cannon lasts 1 hour from creation (TCoE p. 18): never longer than that from now.
        endsAt: Math.min(time(c['endsAt'], s.clock.now + def.cannon.durationSec) ?? s.clock.now + def.cannon.durationSec, s.clock.now + def.cannon.durationSec),
        inRange: bool(c['inRange'], true),
      };
    }
  }
  for (const side of ['left', 'right'] as const) if (hands[side] === 'cannon' && s.cannon?.size === 'tiny') s.hands[side] = 'cannon';
  const tinkerIds = new Set<string>();
  s.tinkered = Array.isArray(r['tinkered']) ? r['tinkered'].flatMap((t, i) => {
    if (!isObj(t) || typeof t['text'] !== 'string' || !t['text'].trim()) return [];
    let id = (str(t['id'], 60) ?? '') || `tinker-${i}`;
    while (tinkerIds.has(id)) id = `${id}-${i}`;
    tinkerIds.add(id);
    return [{ id, text: t['text'].trim().slice(0, 180).trim(), at: time(t['at'], 0) ?? 0 }];
  }).slice(-(def.magicalTinkering?.max ?? 0) || undefined) : [];
  if (!def.magicalTinkering) s.tinkered = [];
  s.hidden = bool(r['hidden']);
  s.grappling = isObj(r['grappling']) && typeof r['grappling']['target'] === 'string' ? { target: r['grappling']['target'].slice(0, 100), dragging: bool(r['grappling']['dragging']) } : null;
  if (isObj(r['readied']) && typeof r['readied']['response'] === 'string') {
    const x = r['readied'];
    s.readied = { trigger: str(x['trigger'], 160) ?? '', response: (x['response'] as string).slice(0, 160), attack: bool(x['attack']),
      ...(typeof x['weapon'] === 'string' && def.attacks.some(a => a.id === x['weapon']) ? { weapon: x['weapon'] } : {}), spell: typeof x['spell'] === 'string' && spellNames.has(x['spell']) ? x['spell'] : null, at: time(x['at'], s.clock.now) ?? s.clock.now };
  }
  s.sanity = def.houseRules.sanity ? int(r['sanity'], 0, sanityMax ?? 99, sanityMax ?? 0) : null;
  s.notes = str(r['notes'], 20000) ?? '';
  s.seq = int(r['seq'], 1, 1e9, 1);
  // Three successes: stable (PHB p. 197). Everything else cross-field is the shared normalize pass.
  if (s.hp <= 0 && s.death.f < 3 && s.death.s >= 3) s.death = { ...s.death, s: 0, f: 0, stable: true };
  return normalize(def, s);
}
