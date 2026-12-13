/**
 * One place for the state's cross-field rules. Run at the end of every applied action and on every load,
 * so the engine and a save/load round trip agree on what a valid character looks like:
 * numbers finite and in range, death and consciousness consistent, hands holding only what's available,
 * concentration and readied actions matching, and timers that have run out gone.
 */
import { CLOCK_START, HOUR, ROUND } from './core';
import { CharacterDef } from './defs';
import { hpMax, incapacitated, nums } from './derive';
import { handItems } from './items';
import { CharacterState } from './state';

/** Shared caps: the engine never keeps more than a load would. */
export const CAPS = {
  /** Game time limit (seconds). */
  time: 1e10,
  temp: 999,
  effects: 100,
  concSaves: 20,
  conditionSaves: 10,
  spellsPerTurn: 10,
  items: 300,
  dropped: 20,
  label: 160,
  name: 120,
  target: 100,
} as const;

const whole = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.floor(v))) : fallback;
const cut = (v: string | null, max: number): string | null => v === null ? null : v.slice(0, max).trim();

/** Song of Rest and similar dice: a real die only. */
export const DIE = /^d(?:4|6|8|10|12)$/;

export function normalize(def: CharacterDef, s: CharacterState): CharacterState {
  // ── Clock ──
  const now = s.clock.now = whole(s.clock.now, 0, CAPS.time, CLOCK_START);
  for (const k of ['lastLongRest', 'lastLongRestEnd'] as const) {
    const t = s.clock[k];
    s.clock[k] = t === null || !Number.isFinite(t) ? null : Math.max(0, Math.min(now, Math.floor(t)));
  }

  // ── Plain numbers ──
  s.hitDice = whole(s.hitDice, 0, def.level, def.level);
  s.exhaustion = whole(s.exhaustion, 0, 6, 0);
  s.slots = def.spellcasting.slots.map((max, i) => whole(s.slots[i], 0, max, max));
  s.resources = Object.fromEntries(def.resources.map(r => [r.id, whole(s.resources[r.id], 0, r.max, r.max)]));
  for (const k of Object.keys(s.ammoFired)) s.ammoFired[k] = whole(s.ammoFired[k], 0, 9999, 0);
  s.hpMaxReduction = whole(s.hpMaxReduction ?? 0, 0, def.hpMax, 0);
  s.temp = whole(s.temp, 0, CAPS.temp, 0);
  if (s.temp === 0) s.tempSource = null;
  const sanityMax = nums(def).sanityMax;
  s.sanity = def.houseRules.sanity && sanityMax !== null ? whole(s.sanity, 0, sanityMax, sanityMax) : null;
  s.seq = whole(s.seq, 1, 1e9, 1);

  // ── Life and death ──
  if (s.exhaustion >= 6 || hpMax(def, s) <= 0) s.death.dead = true;
  const max = hpMax(def, s);
  s.hp = whole(s.hp, 0, max, max);
  s.death.s = whole(s.death.s, 0, 3, 0);
  s.death.f = whole(s.death.f, 0, 3, 0);
  if (!s.death.dead && s.hp === 0 && s.death.f >= 3) s.death.dead = true;
  if (s.death.dead) {
    s.hp = 0;
    s.death.stable = false;
    s.death.wakesAt = null;
  } else if (s.hp > 0) {
    s.death = { s: 0, f: 0, stable: false, dead: false, wakesAt: null };
    s.conditions = s.conditions.filter(c => !(c.id === 'unconscious' && c.source === 'dying'));
  } else {
    if (s.death.stable && (s.death.wakesAt === null || !Number.isFinite(s.death.wakesAt))) s.death.wakesAt = now + HOUR;
    // Stable and the wake-up time has passed: up with 1 HP (PHB p.197).
    if (s.death.stable && s.death.wakesAt !== null && s.death.wakesAt <= now) {
      s.hp = 1;
      s.death = { s: 0, f: 0, stable: false, dead: false, wakesAt: null };
      s.conditions = s.conditions.filter(c => !(c.id === 'unconscious' && c.source === 'dying'));
    } else if (!s.conditions.some(c => c.id === 'unconscious')) {
      s.conditions.push({ id: 'unconscious', endsAt: null, source: 'dying' });
    }
  }
  if (!s.death.stable) s.death.wakesAt = null;

  // ── Timers ──
  const live = (t: number | null) => t === null || t > now;
  s.conditions = s.conditions.filter((c, i, all) => live(c.endsAt) && all.findIndex(x => x.id === c.id) === i);
  s.conditionSaves = (s.conditionSaves ?? []).filter(x => s.conditions.some(c => c.id === x.condition)).slice(0, CAPS.conditionSaves);
  const seen = new Set<string>();
  s.effects = s.effects.filter(e => live(e.endsAt) && !seen.has(e.id) && !!seen.add(e.id)).slice(-CAPS.effects);
  for (const e of s.effects) e.name = e.name.slice(0, CAPS.name).trim() || 'Effect';
  if (s.cannon) {
    if (!def.cannon) s.cannon = null;
    else {
      s.cannon.endsAt = Math.min(s.cannon.endsAt, now + def.cannon.durationSec);
      s.cannon.hp = whole(s.cannon.hp, 1, def.cannon.hpPerLevel * def.level, def.cannon.hpPerLevel * def.level);
      s.cannon.temp = whole(s.cannon.temp, 0, CAPS.temp, 0);
      if (s.cannon.endsAt <= now) s.cannon = null;
    }
  }
  if (s.readied && now - s.readied.at >= ROUND) s.readied = null;

  // ── Concentration and readied actions ──
  if (s.conc) {
    const sp = def.spells.find(x => x.name === s.conc!.spell);
    const c = s.conc;
    c.slot = whole(c.slot, 0, s.slots.length, 0);
    if (!sp || (!sp.conc && !c.readied) || !live(c.endsAt) || (c.slot !== 0 && c.slot < sp.level)) s.conc = null;
  }
  if (s.conc?.readied && s.readied?.spell !== s.conc.spell) s.conc = null;
  if (s.readied?.spell && !(s.conc?.readied && s.conc.spell === s.readied.spell)) s.readied = null;
  // Incapacitated (0 HP and dead included): no concentration, grapple or readied action (PHB p.203, p.290).
  if (incapacitated(s)) { s.conc = null; s.grappling = null; s.readied = null; }
  if (!s.conc) s.concSaves = [];
  s.concSaves = s.concSaves.filter(dc => Number.isFinite(dc)).map(dc => Math.max(10, Math.floor(dc))).slice(0, CAPS.concSaves);
  if (s.grappling) s.grappling.target = s.grappling.target.slice(0, CAPS.target).trim() || 'a creature';
  if (s.readied) { s.readied.trigger = cut(s.readied.trigger, CAPS.label) ?? ''; s.readied.response = cut(s.readied.response, CAPS.label) ?? ''; }

  // ── Combat ──
  const c = s.combat;
  if (c) {
    s.rest = null;
    c.round = whole(c.round, 0, 10000, 0);
    c.move = typeof c.move === 'number' && Number.isFinite(c.move) ? Math.max(0, Math.min(1000, c.move)) : 0;
    c.spells = c.spells.slice(0, CAPS.spellsPerTurn);
    c.lastAction = cut(c.lastAction, CAPS.label);
    c.lastBonus = cut(c.lastBonus, CAPS.label);
    c.lastReaction = cut(c.lastReaction, CAPS.label);
    c.initiative = c.initiative === null || !Number.isFinite(c.initiative) ? null : Math.floor(c.initiative);
    c.deathSaveDue = c.deathSaveDue && !s.death.dead && s.hp === 0 && !s.death.stable;
    c.attacks = whole(c.attacks ?? 0, 0, 8, 0);
  } else s.cover = null;
  if (s.rest && s.rest.song !== null && !DIE.test(s.rest.song)) s.rest.song = null;

  // ── Inventory and hands ──
  for (const i of s.inventory) i.quantity = whole(i.quantity, 0, 9999, 1);
  s.inventory = s.inventory.slice(0, CAPS.items);
  const avail = handItems(def, s);
  const item = (id: string | null) => id ? avail.find(h => h.id === id) ?? null : null;
  for (const side of ['left', 'right'] as const) if (s.hands[side] && !item(s.hands[side])) s.hands[side] = null;
  for (const side of ['left', 'right'] as const) {
    const id = s.hands[side];
    const h = item(id);
    if (!h || !id) continue;
    const other = side === 'left' ? 'right' : 'left';
    if (h.hands === 2 && s.hands[other] !== id) {
      // A two-handed item fills both hands, or it isn't held.
      if (s.hands[other] === null) s.hands[other] = id; else s.hands[side] = null;
    }
  }
  if (s.hands.left && s.hands.left === s.hands.right && item(s.hands.left)?.hands !== 2) s.hands.right = null;
  // Unconscious: you drop whatever you're holding (PHB appendix A); a strapped-on shield stays.
  if (s.conditions.some(x => x.id === 'unconscious')) {
    for (const side of ['left', 'right'] as const) {
      const id = s.hands[side];
      if (!id || item(id)?.worn) continue;
      if (s.hands.left === id) s.hands.left = null;
      if (s.hands.right === id) s.hands.right = null;
      if (id !== 'cannon') s.dropped = [...(s.dropped ?? []), id];
    }
  }
  const ids = new Set(avail.map(h => h.id));
  s.dropped = [...new Set(s.dropped ?? [])].filter(id => ids.has(id) && s.hands.left !== id && s.hands.right !== id).slice(-CAPS.dropped);
  return s;
}
