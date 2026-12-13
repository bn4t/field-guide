/**
 * Property-based fuzz of the rules engine as a state machine.
 *
 * For each character and many seeds, a random but plausible action sequence
 * covering the whole Action union (real spell, resource, attack, hand-item and
 * inventory ids, mixed with unknown ids, negative, huge, fractional, NaN and
 * infinite numbers, empty and over-long text) is applied one step at a time.
 * After every step the result is checked against invariants derived from
 * engine.ts, state.ts, derive.ts and the 2014 rules; every accepted state must
 * also survive a JSON save/restore round trip unchanged.
 *
 * A transition that breaks an invariant is recorded and then discarded, so one
 * bug can't cascade into others and the walk keeps exploring from the last
 * good state. Each distinct violation (invariant × action type) is shrunk
 * automatically and printed with its seed, step and a replayable action list:
 * replay it from `fresh(def, nums(def).sanityMax)` with engine RNG
 * `seeded((seed ^ 0x5eed) >>> 0)`. Everything here is deterministic.
 *
 * A second block corrupts saved states (random garbage and targeted
 * inconsistencies) and checks that restore() never throws, yields a state
 * that satisfies the same invariants, and is idempotent.
 */
import { CONDITIONS, Condition, DAY, HOUR, MINUTE, ROUND } from '../core';
import { ARTIFICER, BARD } from '../characters';
import { CharacterDef } from '../defs';
import { Action, Result, apply } from '../engine';
import { cannonMax, cannonToolsReady, handItem, handItems, hpMax, incapacitated, isDead, isDying, nums, preparedLimit, toolsReady } from '../derive';
import { Rng } from '../dice';
import { CharacterState, fresh, freshCombat, restore } from '../state';
import { seeded } from '../testing/helpers';

// ── Budget ──────────────────────────────────────────────────────────

const SEQUENCES = 200; // per character
const STEPS = 60; // actions per sequence
const LONG_SEQUENCES = 20; // a few long walks, for state that builds up slowly
const LONG_STEPS = 400;
const HOSTILE_SEQUENCES = 60; // extra walks where half of all numbers are hostile
const DETERMINISM_SEEDS = 30;
const RESTORE_CASES = 500; // corrupted saves per character
const ENGINE_SALT = 0x5eed;
const engineRng = (seed: number) => seeded((seed ^ ENGINE_SALT) >>> 0);

// ── Seeded generator ────────────────────────────────────────────────

class Gen {
  /** `hostile` is the chance that a numeric argument is a hostile value instead of a plausible one. */
  constructor(private readonly rng: Rng, readonly hostile = 0.12) {}
  f(): number { return this.rng(); }
  int(lo: number, hi: number): number { return lo + Math.floor(this.rng() * (hi - lo + 1)); }
  pick<T>(xs: readonly T[]): T { return xs[Math.floor(this.rng() * xs.length)]; }
  chance(p: number): boolean { return this.rng() < p; }
  maybe<T>(p: number, v: () => T): T | undefined { return this.rng() < p ? v() : undefined; }
}

// NaN is listed several times: it's the value that slips through Math.min/Math.max clamps.
const HOSTILE = [0, -1, -6, 0.4, 1.5, 2.7, 9999, 10_000, 1e6, 1e12, 1e300, NaN, NaN, NaN, NaN, Infinity, -Infinity, -0];
const LONG = 'a very long description that keeps on going '.repeat(6);
const TEXTS = ['', '   ', 'goblin', 'the door opens', 'Aria', '  padded  ', 'ünïcødé ✨', '"quote" <b>', LONG];
const ITEM_NAMES = ['Spare dagger', 'Greatsword', 'Rope (50 ft)', 'Rapier', 'Light crossbow', 'Potion of climbing', '', '   ', LONG];
const ITEM_NOTES = ['', 'two-handed', 'worn', 'attuned to me', 'infused focus', LONG];
const TERRAINS = ['normal', 'difficult', 'crawl', 'crawl-difficult', 'climb', 'climb-difficult', 'swim', 'swim-difficult', 'squeeze'] as const;
const COMBAT_KINDS = ['dash', 'disengage', 'dodge', 'help', 'hide', 'search', 'use-object', 'improvise', 'stabilize-other', 'grapple', 'shove', 'escape'] as const;
const EDIT_FIELDS = ['hp', 'temp', 'hitDice', 'exhaustion', 'sanity'] as const;
const TURN_FIELDS = ['action', 'bonus', 'reaction', 'object', 'draw', 'stow'] as const;
const FORMS = ['ballista', 'flame', 'protector'] as const;
const SONGS = [undefined, null, 'd6', 'd6', 'd8', 'd0', 'd1', 'd1001', 'x'];
type Tags = NonNullable<Extract<Action, { type: 'addItem' }>['tags']>;
const TAGS = ['weapon', 'shield', 'focus', 'instrument', 'tool', 'consumable', 'worn', 'attuned', 'infused', 'two-handed', 'container', 'gear', 'bogus'];

/** Every action type; `satisfies` makes the compiler flag a type missing here. */
const ALL_TYPES = Object.keys({
  damage: 1, heal: 1, gainTemp: 1, deathSave: 1, stabilized: 1, revive: 1, concSave: 1, dropConcentration: 1, setExhaustion: 1, toggleCondition: 1, conditionSave: 1, setInspiration: 1,
  cast: 1, releaseReadied: 1, useResource: 1, flashOfGenius: 1, togglePrepared: 1, setPrepared: 1,
  startCombat: 1, setInitiative: 1, startTurn: 1, endTurn: 1, endCombat: 1, move: 1, standUp: 1, dropProne: 1, combatAction: 1, attack: 1, ready: 1, useTurn: 1, objectInteraction: 1, releaseGrapple: 1, setDragging: 1, setHidden: 1, setCover: 1, setEngaged: 1,
  equip: 1, stow: 1, drop: 1, pickUp: 1, addItem: 1, updateItem: 1, removeItem: 1,
  buildCannon: 1, activateCannon: 1, damageCannon: 1, healCannon: 1, dismissCannon: 1, cannonRange: 1,
  tinker: 1, untinker: 1,
  advance: 1, addEffect: 1, removeEffect: 1, shortRest: 1, spendHitDie: 1, finishRest: 1, longRest: 1, recoverAmmo: 1,
  setSanity: 1, setNotes: 1,
  edit: 1, editSlots: 1, editResource: 1, editDeath: 1, editTurn: 1, editMove: 1, editCannon: 1, editClock: 1, editEffect: 1,
} satisfies Record<Action['type'], 1>) as Action['type'][];

/** Action types this character can never have accepted. */
function impossibleFor(def: CharacterDef): Set<string> {
  return new Set([
    ...(def.resources.every(r => !r.uses.length) ? ['useResource'] : []),
    ...(!def.cannon ? ['buildCannon', 'activateCannon', 'damageCannon', 'healCannon', 'dismissCannon', 'cannonRange', 'editCannon'] : []),
    ...(!def.magicalTinkering ? ['tinker', 'untinker'] : []),
    ...(!def.flashOfGenius ? ['flashOfGenius'] : []),
    ...(def.spellcasting.kind !== 'prepared' ? ['togglePrepared', 'setPrepared'] : []),
    ...(!def.houseRules.sanity ? ['setSanity'] : []),
  ]);
}

/** One random action, with arguments drawn from the definition and the current state. */
function genAction(def: CharacterDef, s: CharacterState, g: Gen): Action {
  const spellNames = [...def.spells.map(x => x.name), ...def.spells.map(x => x.id), 'Wish', ''];
  const leveled = def.spells.filter(x => x.level > 0 && !x.always).map(x => x.name);
  const resources = [...def.resources.map(r => r.id), 'mana'];
  const attacks = [...def.attacks.map(a => a.id), 'vorpal'];
  const invIds = [...s.inventory.map(i => i.id), ...def.inventory.map(i => i.id), 'item-404'];
  const handIds = [...def.handItems.map(h => h.id), 'cannon', ...s.inventory.map(i => `inventory:${i.id}`), 'inventory:item-404', 'vorpal'];
  const fxIds = [...s.effects.map(e => e.id), 'fx-404'];
  const tinkerIds = [...s.tinkered.map(t => t.id), 'tinker-404'];
  const conds: Condition[] = [...CONDITIONS.map(c => c.id), 'zombified' as Condition];
  const nSlots = def.spellcasting.slots.length;
  const num = (plausible: () => number, p = g.hostile) => (g.chance(p) ? g.pick(HOSTILE) : plausible());
  const amount = () => num(() => (g.chance(0.85) ? g.int(1, 12) : g.int(13, 90)));
  const text = () => g.pick(TEXTS);
  const optText = () => g.maybe(0.6, text);
  const bool = () => g.chance(0.5);
  const hand = () => g.pick(['left', 'right'] as const);
  const via = () => g.maybe(0.5, () => g.pick(['free', 'action'] as const));
  const tags = () => g.maybe(0.3, () => [...new Set(Array.from({ length: g.int(0, 3) }, () => g.pick(TAGS)))] as Tags);
  const fight = !!s.combat;
  const down = s.hp === 0;
  const free = s.hands.left === null || s.hands.right === null;
  const full = s.hands.left !== null && s.hands.right !== null;
  // Bias toward the character's own gear and weapons in hand, so deeper states (cannon, tinkering, ammo) get reached.
  const equipId = () => (g.chance(0.6) ? g.pick(def.handItems).id : g.pick(handIds));
  const inHand = def.attacks.filter(a => !a.requires || s.hands.left === a.requires || s.hands.right === a.requires);
  const ready = (inHand.some(a => a.ammo) ? inHand.filter(a => a.ammo) : inHand).map(a => a.id);
  const dead = isDead(s);
  const low = s.hp < hpMax(def, s) / 2;
  const cannon = !!s.cannon;
  const myTurn = !!s.combat?.turn;
  // Inventory lines behind what's in hand: consuming, emptying or editing them must keep the hands valid.
  const heldInv = [s.hands.left, s.hands.right].flatMap(id => (id?.startsWith('inventory:') ? [id.slice(10)] : def.handItems.filter(h => h.id === id && h.inventoryId).map(h => h.inventoryId!)));
  const invPick = () => (heldInv.length && g.chance(0.4) ? g.pick(heldInv) : g.pick(invIds));
  const ammoGear = def.attacks.filter(a => a.ammo && a.requires).flatMap(a => def.handItems.filter(h => h.id === a.requires));
  const twoHandedAmmo = ammoGear.some(h => h.hands === 2);
  const ammo = def.resources.filter(r => r.ammo).map(r => r.id);
  const cannonGear = def.cannon && !s.cannon && free ? handItems(def, s).filter(h => h.cannonTool && h.hands === 1) : [];

  const table: [number, () => Action][] = [
    // Health
    [4, () => ({ type: 'damage', amount: amount(), crit: g.maybe(0.3, bool), source: optText(), damageType: g.maybe(0.4, () => g.pick(['fire', 'necrotic', ' Poison ', 'psychic', 'bludgeoning', ''])), melee5: g.maybe(0.3, bool), reduceMax: g.maybe(0.08, bool) })],
    [low ? 6 : 2.5, () => ({ type: 'heal', amount: amount(), source: optText() })],
    [2, () => ({ type: 'gainTemp', amount: amount(), source: optText(), keep: g.maybe(0.3, () => g.pick(['old', 'new'] as const)) })],
    [down ? 8 : 1, () => ({ type: 'deathSave', natural: num(() => g.int(1, 20)), force: g.maybe(0.2, bool) })],
    [down ? 2 : 0.5, () => ({ type: 'stabilized', source: optText() })],
    [dead ? 12 : 0.5, () => ({ type: 'revive', hp: g.maybe(0.6, () => num(() => g.int(1, 60))), source: optText() })],
    [s.concSaves.length ? 4 : 0.5, () => ({ type: 'concSave', success: bool() })],
    [1, () => ({ type: 'dropConcentration' })],
    [1.5, () => ({ type: 'setExhaustion', level: num(() => (g.chance(0.75) ? g.int(0, 2) : g.int(3, 6))) })],
    // Conditions mostly toggle off again, or the walk would spend most of its time incapacitated.
    [s.conditions.length ? 4 : 2, () => ({ type: 'toggleCondition', condition: s.conditions.length && g.chance(0.6) ? g.pick(s.conditions).id : g.pick(conds), durationSec: g.chance(0.5) ? undefined : g.chance(0.15) ? null : num(() => g.pick([6, 60, 600, HOUR]), Math.max(0.25, g.hostile)), source: optText() })],
    [1.5, () => ({
      type: 'toggleCondition', condition: g.pick(conds), durationSec: g.maybe(0.3, () => num(() => g.pick([6, 60]))), magicalSleep: g.maybe(0.3, bool),
      until: g.maybe(0.5, () => ({ boundary: g.pick(['start', 'end', 'middle'] as const) as 'start', turns: num(() => g.int(1, 3)) })),
      save: g.maybe(0.5, () => ({ ability: g.pick(['wis', 'con', 'luck'] as const) as 'wis', dc: num(() => g.int(8, 18)), when: g.pick(['start', 'end'] as const) })),
      endsOn: g.maybe(0.4, () => [g.pick(['damage', 'attack', 'cast', 'sneeze'] as const) as 'damage']),
    })],
    [s.conditionSaves.length ? 5 : 0.3, () => ({ type: 'conditionSave', condition: s.conditionSaves.length && g.chance(0.8) ? g.pick(s.conditionSaves).condition : g.pick(conds), success: bool() })],
    [0.5, () => ({ type: 'setInspiration', value: bool() })],
    // Spells and features
    [8, () => ({
      type: 'cast', spell: g.pick(spellNames), slot: g.chance(0.6) ? undefined : num(() => g.int(1, nSlots + 1), Math.max(0.25, g.hostile)), ritual: g.maybe(0.2, bool),
      target: g.maybe(0.5, () => g.pick(['self', 'other'] as const)), readied: g.chance(0.12) ? { trigger: text() } : undefined,
    })],
    [s.readied ? 4 : 0.5, () => ({ type: 'releaseReadied' })],
    [3, () => {
      const r = g.chance(0.9) ? g.pick(def.resources) : undefined;
      const use = r && r.uses.length && g.chance(0.9) ? g.pick(r.uses).id : 'nope';
      return { type: 'useResource', resource: r?.id ?? 'mana', use, target: optText(), includeSelf: g.maybe(0.5, bool) };
    }],
    [def.flashOfGenius ? 1 : 0.2, () => ({ type: 'flashOfGenius', target: text() })],
    [1.5, () => ({ type: 'togglePrepared', spell: g.pick(spellNames), force: g.maybe(0.5, bool) })],
    [1, () => ({ type: 'setPrepared', spells: Array.from({ length: g.int(0, 9) }, () => (g.chance(0.9) && leveled.length ? g.pick(leveled) : g.pick(spellNames))), force: g.maybe(0.5, bool) })],
    // Combat
    [fight ? 0.5 : 3, () => ({ type: 'startCombat', surprised: g.maybe(0.3, bool) })],
    [fight ? 1 : 0.2, () => ({ type: 'setInitiative', value: num(() => g.int(-2, 25)) })],
    [fight ? (myTurn ? 0.5 : 8) : 0.5, () => ({ type: 'startTurn' })],
    [myTurn ? 3 : 0.5, () => ({ type: 'endTurn' })],
    [fight ? 1.5 : 0.3, () => ({ type: 'endCombat' })],
    [myTurn ? 6 : 0.5, () => ({ type: 'move', feet: num(() => g.pick([5, 10, 15, 20, 30, 2.5])), terrain: g.maybe(0.5, () => g.pick(TERRAINS)) })],
    [1.5, () => ({ type: 'standUp' })],
    [1, () => ({ type: 'dropProne' })],
    [myTurn ? 6 : 2, () => ({ type: 'combatAction', kind: myTurn && free && g.chance(0.3) ? 'grapple' : g.pick(COMBAT_KINDS), text: optText(), success: g.maybe(0.8, () => g.chance(0.7)), consume: g.maybe(0.3, invPick), useKit: g.maybe(0.3, bool) })],
    [myTurn ? 6 : 3, () => ({ type: 'attack', attack: g.chance(0.6) && ready.length ? g.pick(ready) : g.pick(attacks), opportunity: g.maybe(0.3, bool) })],
    [1.5, () => ({ type: 'ready', trigger: text(), response: text(), attack: g.maybe(0.5, bool) })],
    [1.5, () => ({ type: 'useTurn', kind: g.pick(['action', 'bonus', 'reaction'] as const), label: text() })],
    [1, () => ({ type: 'objectInteraction', text: text() })],
    [s.grappling ? 3 : 0.3, () => ({ type: 'releaseGrapple' })],
    [s.grappling ? 5 : 0.3, () => ({ type: 'setDragging', dragging: bool() })],
    [0.5, () => ({ type: 'setHidden', hidden: bool() })],
    [fight ? 1.5 : 0.3, () => ({ type: 'setCover', cover: g.pick([null, 'half', 'three-quarters', 'total'] as const) as 'half' })],
    [fight ? 1.5 : 0.3, () => ({ type: 'setEngaged', engaged: bool() })],
    [myTurn ? 3 : 1, () => ({ type: 'attack', attack: g.pick(attacks), thrown: g.maybe(0.5, bool), offhand: g.maybe(0.4, bool) })],
    [1, () => ({ type: 'ready', trigger: text(), response: text(), weapon: g.pick(attacks) })],
    [s.dropped?.length ? 4 : 0.3, () => ({ type: 'pickUp', item: s.dropped?.length && g.chance(0.8) ? g.pick(s.dropped) : equipId(), hand: g.maybe(0.5, hand), via: via() })],
    // Hands and inventory
    [free ? 5 : 1.5, () => ({ type: 'equip', hand: s.hands.left === null ? 'left' : s.hands.right === null ? 'right' : hand(), item: equipId(), via: via() })],
    [full ? 3 : free && twoHandedAmmo && (s.hands.left ?? s.hands.right) ? 3 : 1.5, () => ({ type: 'stow', hand: s.hands.left === null ? 'right' : s.hands.right === null ? 'left' : hand(), via: via() })],
    [ammoGear.length && free ? 1.5 : 0, () => ({ type: 'equip', hand: s.hands.left === null ? 'left' : 'right', item: g.pick(ammoGear).id })],
    [full ? 2 : 1, () => ({ type: 'drop', hand: hand() })],
    [1.5, () => ({ type: 'addItem', name: g.pick(ITEM_NAMES), quantity: g.maybe(0.6, () => num(() => g.int(1, 5))), notes: g.maybe(0.6, () => g.pick(ITEM_NOTES)), tags: tags() })],
    [1.5, () => ({ type: 'updateItem', id: invPick(), name: g.maybe(0.3, () => g.pick(ITEM_NAMES)), quantity: g.maybe(0.5, () => num(() => g.int(0, 5))), notes: g.maybe(0.3, () => g.pick(ITEM_NOTES)), tags: tags() })],
    [1, () => ({ type: 'removeItem', id: invPick() })],
    // Eldritch Cannon
    [cannonGear.length ? 2 : 0, () => ({ type: 'equip', hand: s.hands.left === null ? 'left' : 'right', item: g.pick(cannonGear).id })],
    [def.cannon ? (s.cannon ? 0.5 : cannonToolsReady(def, s) ? 6 : 1.5) : 0.2, () => ({ type: 'buildCannon', form: g.pick(FORMS), size: g.maybe(0.7, () => g.pick(['small', 'tiny'] as const)), legs: g.maybe(0.5, bool), slot: g.maybe(0.2, () => num(() => g.int(1, nSlots + 1))) })],
    [cannon ? 5 : 0.2, () => ({ type: 'activateCannon', move: g.maybe(0.5, bool), protect: g.chance(0.3) ? { amount: amount(), self: bool() } : undefined })],
    [cannon ? 4 : 0.2, () => ({ type: 'damageCannon', amount: amount(), damageType: g.maybe(0.5, () => g.pick(['fire', 'poison', ' Psychic ', 'force'])) })],
    [cannon ? 3 : 0.2, () => ({ type: 'healCannon', amount: amount() })],
    [cannon ? 1.5 : 0.2, () => ({ type: 'dismissCannon' })],
    [cannon ? 2 : 0.2, () => ({ type: 'cannonRange', inRange: bool() })],
    // Magical Tinkering
    [def.magicalTinkering ? (toolsReady(def, s) ? 3 : 1) : 0.2, () => ({ type: 'tinker', text: text() })],
    [s.tinkered.length ? 1.5 : 0.2, () => ({ type: 'untinker', id: g.pick(tinkerIds) })],
    // Time and rest
    [fight ? 0.5 : 3, () => ({ type: 'advance', seconds: num(() => g.pick([6, MINUTE, 10 * MINUTE, HOUR, 8 * HOUR, DAY])), reason: optText() })],
    [1.5, () => ({
      type: 'addEffect', name: text(), seconds: g.chance(0.2) ? null : num(() => g.pick([6, MINUTE, 10 * MINUTE, HOUR])), note: optText(),
      until: g.maybe(0.2, () => g.pick(['start-of-turn', 'end-of-turn', 'never'] as const) as 'start-of-turn'),
      mods: g.maybe(0.5, () => g.pick([
        { ac: 2 }, { dice: [{ on: ['attack', 'save'], add: '1d4' }] }, { dice: [{ on: ['attack', 'save'], add: '-1d4' }] }, { ac: 2, speed: { mult: 2 }, advSaves: ['dex'] },
        { speed: { set: 0 } }, { resist: ['fire'] }, { resist: ['all'] }, { immune: ['frightened'] }, { silenced: true }, { ac: NaN, speed: { mult: Infinity } }, { dice: [{ on: ['vibes'], add: 'lots' }] },
      ] as const) as never),
    })],
    [s.effects.length ? 1 : 0.2, () => ({ type: 'removeEffect', id: g.pick(fxIds) })],
    [fight ? 0.3 : 2, () => ({ type: 'shortRest', song: g.pick(SONGS) })],
    [s.rest ? 4 : 0.5, () => ({ type: 'spendHitDie', face: g.maybe(0.4, () => num(() => g.int(1, def.hitDie))) })],
    [s.rest ? 2.5 : 0.3, () => ({ type: 'finishRest' })],
    [fight ? 0.3 : 2, () => ({ type: 'longRest', force: g.maybe(0.5, bool), fed: g.maybe(0.3, bool) })],
    [Object.values(s.ammoFired).some(x => x > 0) ? 2 : 0.5, () => ({ type: 'recoverAmmo', resource: g.chance(0.7) && ammo.length ? g.pick(ammo) : g.pick(resources) })],
    // Misc
    [0.5, () => ({ type: 'setSanity', value: num(() => g.int(0, 8)) })],
    [0.3, () => ({ type: 'setNotes', text: text() })],
    // Edit mode
    [3, () => {
      const field = g.pick(EDIT_FIELDS);
      const top = { hp: hpMax(def, s), temp: 15, hitDice: def.level, exhaustion: 2, sanity: 8 }[field];
      return { type: 'edit', field, value: num(() => g.int(0, top)) };
    }],
    [1, () => ({ type: 'editSlots', level: num(() => g.int(1, nSlots + 1)), value: num(() => g.int(0, 4)) })],
    [1, () => ({ type: 'editResource', resource: g.pick(resources), value: num(() => g.int(0, 20)) })],
    [0.7, () => ({ type: 'editDeath', s: num(() => g.int(0, 3)), f: num(() => g.int(0, 3)) })],
    [fight ? 1.5 : 0.3, () => ({ type: 'editTurn', field: g.pick(TURN_FIELDS), used: bool() })],
    [fight ? 0.7 : 0.2, () => ({ type: 'editMove', spent: num(() => g.int(0, 60)) })],
    [cannon ? 2 : 0.2, () => ({ type: 'editCannon', hp: g.maybe(0.5, () => num(() => g.int(0, 40))), temp: g.maybe(0.3, () => num(() => g.int(0, 12))), remainingSec: g.maybe(0.3, () => num(() => g.pick([6, 600, HOUR]))) })],
    [0.7, () => ({ type: 'editClock', now: num(() => s.clock.now + g.pick([-DAY, -HOUR, -6, 0, 6, HOUR, DAY])) })],
    [s.effects.length ? 1 : 0.2, () => ({ type: 'editEffect', id: g.pick(fxIds), remainingSec: g.chance(0.2) ? null : num(() => g.pick([6, MINUTE, 10 * MINUTE])) })],
  ];
  const total = table.reduce((n, [w]) => n + w, 0);
  let r = g.f() * total;
  for (const [w, make] of table) { r -= w; if (r < 0) return make(); }
  return table[table.length - 1][1]();
}

// ── Printing and comparing ──────────────────────────────────────────

/** A JS literal: NaN, ±Infinity, -0 and undefined survive, so repros paste back exactly. */
function lit(v: unknown): string {
  if (v === undefined) return 'undefined';
  if (typeof v === 'number') return Object.is(v, -0) ? '-0' : String(v);
  if (typeof v === 'string') {
    if (v.length > 120) for (let n = 1; n <= 60; n++) if (v.length % n === 0 && v === v.slice(0, n).repeat(v.length / n)) return `${JSON.stringify(v.slice(0, n))}.repeat(${v.length / n})`;
    return JSON.stringify(v);
  }
  if (typeof v !== 'object' || v === null) return String(v);
  if (Array.isArray(v)) return v.length > 20 ? `[${v.slice(0, 5).map(lit).join(', ')}, … (${v.length} items)]` : `[${v.map(lit).join(', ')}]`;
  const parts = Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${lit(x)}`);
  return parts.length ? `{ ${parts.join(', ')} }` : '{}';
}

/** First difference between two values, ignoring undefined-valued keys (like toEqual). */
function diff(a: unknown, b: unknown, path = 'state'): string | null {
  if (a === b || Object.is(a, b)) return null;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return `${path}: ${lit(a)} → ${lit(b)}`;
  const ra = a as Record<string, unknown>, rb = b as Record<string, unknown>;
  for (const k of new Set([...Object.keys(ra), ...Object.keys(rb)])) {
    if (ra[k] === undefined && rb[k] === undefined) continue;
    const d = diff(ra[k], rb[k], `${path}.${k}`);
    if (d) return d;
  }
  return null;
}

function nonFinite(v: unknown, path: string): string | null {
  if (typeof v === 'number') return Number.isFinite(v) ? null : `${path} = ${lit(v)}`;
  if (v && typeof v === 'object') for (const k of Object.keys(v)) {
    const d = nonFinite((v as Record<string, unknown>)[k], `${path}.${k}`);
    if (d) return d;
  }
  return null;
}

const errText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

// ── Invariants ──────────────────────────────────────────────────────

interface Ctx { def: CharacterDef; sanityMax: number | null }
/** Returns a description of the violation, or null. `a` is null when checking a restored save. */
type Check = (c: Ctx, s: CharacterState, prev: CharacterState, a: Action | null) => string | null;

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const within = (v: unknown, lo: number, hi: number) => isInt(v) && v >= lo && v <= hi;
const dupe = (xs: string[]) => xs.find((x, i) => xs.indexOf(x) !== i) ?? null;

function heldItem(def: CharacterDef, s: CharacterState, id: string): string {
  const invId = id.startsWith('inventory:') ? id.slice('inventory:'.length) : def.handItems.find(h => h.id === id)?.inventoryId;
  if (!invId) return id === 'cannon' ? `cannon ${lit(s.cannon)}` : 'not a hand item';
  const inv = s.inventory.find(i => i.id === invId);
  return inv ? `inventory ${lit(inv)}` : `inventory item ${invId} is gone`;
}

/** Engine-path checks; all but the first three also run on restore() output. */
const DESCRIPTIONS: Record<string, string> = {
  'apply-never-throws': 'apply() never throws',
  'result-contract': 'a refusal returns the input state object itself (toBe, not just toEqual) with an error and no events or rolls; a success returns a new object',
  'input-not-mutated': 'apply() never mutates its input state',
  'finite-numbers': 'no NaN or ±Infinity anywhere in the state',
  'hp-bounds': '0 ≤ hp ≤ hpMax(def, s), an integer',
  'temp-hp': 'temporary HP is an integer ≥ 0, with no leftover source at 0',
  'hit-dice-bounds': 'Hit Dice are an integer in [0, level]',
  'slot-bounds': 'each spell slot level is an integer in [0, class maximum], with no extra entries',
  'resource-bounds': 'each resource is an integer in [0, max]; edits clamp to max as well',
  'exhaustion-bounds': 'exhaustion is an integer in [0, 6]',
  'death-state': 'death saves are 0–3; no death-save state while hp > 0; stable has a wake time; dead is not stable',
  'dead-means-0-hp': 'a dead character is at 0 HP',
  'conditions-unique': 'conditions are known and unique by id',
  'hands-valid': 'each hand is empty or holds a currently available item; two-handed items fill both hands and only they do',
  'unconscious-drops-items': 'an unconscious character holds nothing but worn items (PHB appendix A)',
  'concentration-valid': 'concentration is on a known concentration spell (or a readied spell) with a valid slot; pending CON saves need concentration',
  'readied-consistency': 'a readied spell and the concentration holding it exist together',
  'incapacitated-consistency': 'incapacitated (including 0 HP and dead) means no concentration, grapple or readied action',
  'timers-pruned': 'anything with an end time ends after now: expired effects, conditions, concentration, cannon, readied actions and stable wake-ups are pruned',
  'clock-monotonic': 'the clock is a non-negative integer that only editClock moves backwards',
  'combat-consistent': 'combat has an integer round ≥ 0, finite move ≥ 0, boolean flags, integer or null initiative, and no open short rest',
  'death-save-due': 'a pending death save means the character is dying',
  'cannon-valid': 'a cannon exists only with the feature, 1 ≤ hp ≤ cannonMax, temp ≥ 0, at most 1 hour left (TCoE p. 18)',
  'prepared-valid': 'prepared spells exist, are leveled, aren’t always-prepared, are unique and fit preparedLimit',
  'inventory-valid': 'inventory items have unique ids, a name and a whole quantity 0–9999 (a line at 0 stays, so it can be restocked)',
  'ids-unique': 'effect and tinkering ids are unique; tinkered objects never exceed the maximum',
  'sanity-bounds': 'sanity is an integer in [0, sanityMax] for the house rule, null otherwise',
  persistence: 'restore(def, JSON.parse(JSON.stringify(s)), sanityMax) deep-equals s',
};

const CHECKS: Record<string, Check> = {
  'finite-numbers': (_, s) => nonFinite(s, 'state'),
  'hp-bounds': ({ def }, s) => (within(s.hp, 0, hpMax(def, s)) ? null : `hp ${lit(s.hp)} outside 0…${hpMax(def, s)} (exhaustion ${s.exhaustion})`),
  'temp-hp': (_, s) => (!isInt(s.temp) || s.temp < 0 ? `temp ${lit(s.temp)}` : s.temp === 0 && s.tempSource !== null ? `tempSource ${lit(s.tempSource)} kept with 0 temporary HP` : null),
  'hit-dice-bounds': ({ def }, s) => (within(s.hitDice, 0, def.level) ? null : `hitDice ${lit(s.hitDice)} outside 0…${def.level}`),
  'slot-bounds': ({ def }, s) => {
    const max = def.spellcasting.slots;
    if (s.slots.length !== max.length) return `${s.slots.length} slot levels, expected ${max.length}`;
    const extra = Object.keys(s.slots).filter(k => !/^\d+$/.test(k));
    if (extra.length) return `slots has non-index entries ${extra.map(k => `${k}=${lit((s.slots as unknown as Record<string, unknown>)[k])}`).join(', ')}`;
    const i = s.slots.findIndex((v, j) => !within(v, 0, max[j]));
    return i < 0 ? null : `level-${i + 1} slots ${lit(s.slots[i])} outside 0…${max[i]}`;
  },
  'resource-bounds': ({ def }, s) => {
    for (const r of def.resources) if (!within(s.resources[r.id], 0, r.max)) return `${r.id} ${lit(s.resources[r.id])} outside 0…${r.max}`;
    const unknown = Object.keys(s.resources).filter(k => !def.resources.some(r => r.id === k));
    return unknown.length ? `unknown resources ${unknown.join(', ')}` : null;
  },
  'exhaustion-bounds': (_, s) => (within(s.exhaustion, 0, 6) ? null : `exhaustion ${lit(s.exhaustion)}`),
  'death-state': (_, s) => {
    const d = s.death;
    if (!within(d.s, 0, 3) || !within(d.f, 0, 3)) return `death counters ${lit(d.s)} ✓ / ${lit(d.f)} ✗`;
    if (s.hp > 0 && (d.s || d.f || d.stable || d.dead || d.wakesAt !== null)) return `hp ${s.hp} with death state ${lit(d)}`;
    if (d.dead && d.stable) return 'dead and stable';
    if (d.stable && d.wakesAt === null) return 'stable with no wake-up time';
    return null;
  },
  'dead-means-0-hp': (_, s) => (isDead(s) && s.hp !== 0 ? `dead (death.dead ${s.death.dead}, exhaustion ${s.exhaustion}) at ${lit(s.hp)} HP` : null),
  'conditions-unique': (_, s) => {
    const ids = s.conditions.map(c => c.id);
    const unknown = ids.find(id => !CONDITIONS.some(c => c.id === id));
    if (unknown) return `unknown condition ${lit(unknown)}`;
    const d = dupe(ids);
    return d ? `duplicate condition ${d}` : null;
  },
  'hands-valid': ({ def }, s) => {
    const extra = Object.keys(s.hands).filter(k => k !== 'left' && k !== 'right');
    if (extra.length) return `extra hands ${extra.join(', ')}`;
    const avail = handItems(def, s);
    for (const side of ['left', 'right'] as const) {
      const id = s.hands[side];
      if (id === null) continue;
      const h = avail.find(x => x.id === id);
      if (!h) return `${side} hand holds ${lit(id)}, which isn’t available (${heldItem(def, s, id)})`;
      if (h.hands === 2 && !(s.hands.left === id && s.hands.right === id)) return `two-handed ${id} held in one hand: ${lit(s.hands)} (${heldItem(def, s, id)})`;
    }
    const both = s.hands.left !== null && s.hands.left === s.hands.right ? avail.find(x => x.id === s.hands.left) : undefined;
    return both && both.hands !== 2 ? `one-handed ${both.id} fills both hands (${heldItem(def, s, both.id)})` : null;
  },
  'unconscious-drops-items': ({ def }, s) => {
    if (!s.conditions.some(c => c.id === 'unconscious')) return null;
    const held = [s.hands.left, s.hands.right].filter((id): id is string => id !== null && !handItem(def, s, id)?.worn);
    return held.length ? `unconscious while holding ${[...new Set(held)].join(' and ')}` : null;
  },
  'concentration-valid': ({ def }, s) => {
    const c = s.conc;
    if (!c) return s.concSaves.length ? `${s.concSaves.length} pending concentration saves without concentration` : null;
    const sp = def.spells.find(x => x.name === c.spell);
    if (!sp) return `concentrating on unknown spell ${lit(c.spell)}`;
    if (!sp.conc && !c.readied) return `concentrating on ${sp.name}, which isn’t a concentration spell, without readying it`;
    if (!within(c.slot, 0, s.slots.length)) return `concentration slot ${lit(c.slot)}`;
    if (c.slot !== 0 && c.slot < sp.level) return `${sp.name} held with a level-${c.slot} slot`;
    if (s.concSaves.some(dc => !isInt(dc) || dc < 10)) return `concentration DCs ${lit(s.concSaves)}`;
    return null;
  },
  'readied-consistency': (_, s) => {
    const held = s.conc?.readied ? s.conc.spell : null;
    const readied = s.readied?.spell ?? null;
    if (held === readied) return null;
    return held ? `holding the readied ${held} with ${s.readied ? `readied action ${lit(s.readied.response)}` : 'no readied action to release it'}` : `readied spell ${readied} without concentration holding it`;
  },
  'incapacitated-consistency': (_, s) => {
    if (!incapacitated(s)) return null;
    const why = isDead(s) ? 'dead' : s.hp <= 0 ? 'at 0 HP' : s.conditions.map(c => c.id).join('+');
    if (s.conc) return `${why} but concentrating on ${s.conc.spell}`;
    if (s.grappling) return `${why} but grappling ${lit(s.grappling.target)}`;
    if (s.readied) return `${why} but holding a readied action`;
    return null;
  },
  'timers-pruned': (_, s) => {
    const now = s.clock.now;
    const over = (t: number | null) => t !== null && !(t > now);
    for (const c of s.conditions) if (over(c.endsAt)) return `condition ${c.id} ends at ${lit(c.endsAt)} but now is ${now}`;
    for (const e of s.effects) if (over(e.endsAt)) return `effect ${lit(e.name)} ends at ${lit(e.endsAt)} but now is ${now}`;
    if (s.conc && over(s.conc.endsAt)) return `concentration on ${s.conc.spell} ends at ${lit(s.conc.endsAt)} but now is ${now}`;
    if (s.cannon && over(s.cannon.endsAt)) return `cannon ends at ${lit(s.cannon.endsAt)} but now is ${now}`;
    if (s.death.stable && s.hp === 0 && !isDead(s) && over(s.death.wakesAt)) return `stable, due to wake at ${lit(s.death.wakesAt)}, still down at ${now}`;
    if (s.readied && now - s.readied.at >= ROUND) return `readied action from ${s.readied.at} still held at ${now}`;
    return null;
  },
  'clock-monotonic': (_, s, prev, a) => {
    if (!isInt(s.clock.now) || s.clock.now < 0) return `clock ${lit(s.clock.now)}`;
    if (a && a.type !== 'editClock' && s.clock.now < prev.clock.now) return `clock went back from ${prev.clock.now} to ${s.clock.now}`;
    return null;
  },
  'combat-consistent': (_, s) => {
    const c = s.combat;
    if (!c) return null;
    if (s.rest) return 'a short rest is open during combat';
    if (!isInt(c.round) || c.round < 0) return `round ${lit(c.round)}`;
    if (!Number.isFinite(c.move) || c.move < 0) return `move ${lit(c.move)}`;
    for (const k of ['turn', 'surprised', 'action', 'bonus', 'reaction', 'object', 'draw', 'stow', 'dash', 'disengage', 'companionMoved', 'deathSaveDue'] as const) if (typeof c[k] !== 'boolean') return `${k} ${lit(c[k])}`;
    if (c.initiative !== null && !isInt(c.initiative)) return `initiative ${lit(c.initiative)}`;
    return Array.isArray(c.spells) ? null : 'spells isn’t a list';
  },
  'death-save-due': (_, s) => (s.combat?.deathSaveDue && !isDying(s) ? `deathSaveDue while ${isDead(s) ? 'dead' : s.death.stable ? 'stable' : `conscious at ${s.hp} HP`}` : null),
  'cannon-valid': ({ def }, s) => {
    const c = s.cannon;
    if (!c) return null;
    if (!def.cannon) return `${def.short} has a cannon`;
    if (!within(c.hp, 1, cannonMax(def))) return `cannon hp ${lit(c.hp)} outside 1…${cannonMax(def)}`;
    if (!isInt(c.temp) || c.temp < 0) return `cannon temp ${lit(c.temp)}`;
    return c.endsAt - s.clock.now > def.cannon.durationSec ? `cannon has ${c.endsAt - s.clock.now} s left (max ${def.cannon.durationSec})` : null;
  },
  'prepared-valid': ({ def }, s) => {
    if (def.spellcasting.kind !== 'prepared') return s.prepared.length ? `known caster with prepared ${lit(s.prepared)}` : null;
    for (const name of s.prepared) {
      const sp = def.spells.find(x => x.name === name);
      if (!sp || sp.level === 0 || sp.always) return `can’t prepare ${lit(name)}`;
    }
    const d = dupe(s.prepared);
    if (d) return `${d} prepared twice`;
    return s.prepared.length > preparedLimit(def) ? `${s.prepared.length} prepared, limit ${preparedLimit(def)}` : null;
  },
  'inventory-valid': (_, s) => {
    for (const i of s.inventory) {
      if (!within(i.quantity, 0, 9999)) return `${i.id} (${lit(i.name)}) has quantity ${lit(i.quantity)}`;
      if (!i.name.trim()) return `${i.id} has no name`;
    }
    const d = dupe(s.inventory.map(i => i.id));
    return d ? `duplicate item id ${d}` : null;
  },
  'ids-unique': ({ def }, s) => {
    const d = dupe(s.effects.map(e => e.id)) ?? dupe(s.tinkered.map(t => t.id));
    if (d) return `duplicate id ${d}`;
    const max = def.magicalTinkering?.max ?? 0;
    return s.tinkered.length > max ? `${s.tinkered.length} tinkered objects (max ${max})` : null;
  },
  'sanity-bounds': ({ def, sanityMax }, s) => {
    if (!def.houseRules.sanity) return s.sanity === null ? null : `sanity ${lit(s.sanity)} without the house rule`;
    return within(s.sanity, 0, sanityMax ?? 0) ? null : `sanity ${lit(s.sanity)} outside 0…${sanityMax}`;
  },
  persistence: ({ def, sanityMax }, s) => {
    let back: CharacterState;
    try { back = restore(def, JSON.parse(JSON.stringify(s)), sanityMax); } catch (e) { return `restore threw ${errText(e)}`; }
    const d = diff(s, back);
    return d ? `restore changed ${d}` : null;
  },
};
const CHECK_LIST = Object.entries(CHECKS);
const ENGINE_CHECKS = ['apply-never-throws', 'result-contract', 'input-not-mutated', ...Object.keys(CHECKS)];

function runChecks(ctx: Ctx, s: CharacterState, prev: CharacterState, a: Action | null): Finding[] {
  const out: Finding[] = [];
  for (const [check, fn] of CHECK_LIST) {
    let d: string | null;
    try { d = fn(ctx, s, prev, a); } catch (e) { d = `check threw ${errText(e)}`; }
    if (d) out.push({ check, detail: d });
  }
  return out;
}

// ── One step ────────────────────────────────────────────────────────

interface Finding { check: string; detail: string }

function step(ctx: Ctx, prev: CharacterState, a: Action, rng: Rng): { result: Result | null; findings: Finding[] } {
  const before = structuredClone(prev);
  let r: Result;
  try { r = apply(ctx.def, prev, a, rng); } catch (e) { return { result: null, findings: [{ check: 'apply-never-throws', detail: errText(e) }] }; }
  const findings: Finding[] = [];
  const mutated = diff(before, prev);
  if (mutated) findings.push({ check: 'input-not-mutated', detail: mutated });
  if (!r.ok && r.code === 'internal') return { result: r, findings: [{ check: 'apply-never-throws', detail: 'an internal error was caught (see the console)' }] };
  if (!r.ok) {
    if (!r.code) findings.push({ check: 'result-contract', detail: `refused (${r.error}) without a code` });
    if (r.state !== prev) findings.push({ check: 'result-contract', detail: `refused (${r.error}) but returned another state object; ${diff(prev, r.state) ?? 'deep-equal'}` });
    else if (r.events.length || r.rolls.length) findings.push({ check: 'result-contract', detail: `refused (${r.error}) with ${r.events.length} events and ${r.rolls.length} rolls` });
    else if (!r.error) findings.push({ check: 'result-contract', detail: 'refused without an error message' });
    return { result: r, findings };
  }
  if (r.state === prev) findings.push({ check: 'result-contract', detail: 'success returned the input state object' });
  findings.push(...runChecks(ctx, r.state, prev, a));
  return { result: r, findings };
}

// ── Walks ───────────────────────────────────────────────────────────

interface Hit extends Finding { seed: number; step: number; action: Action; prefix: Action[] }
interface Walk { final: CharacterState; texts: string[]; hits: Hit[]; snapshots: CharacterState[]; accepted: Map<string, number> }

function walk(ctx: Ctx, seed: number, steps: number, hostile?: number): Walk {
  const g = new Gen(seeded(seed), hostile);
  const rng = engineRng(seed);
  let s = fresh(ctx.def, ctx.sanityMax);
  const kept: Action[] = [], texts: string[] = [], hits: Hit[] = [], snapshots: CharacterState[] = [];
  const accepted = new Map<string, number>();
  for (let i = 0; i < steps; i++) {
    const a = genAction(ctx.def, s, g);
    const { result, findings } = step(ctx, s, a, rng);
    for (const f of findings) hits.push({ ...f, seed, step: i, action: a, prefix: [...kept] });
    // Discard a transition that broke something, so the walk continues from a good state.
    if (!result || findings.length || !result.ok) continue;
    accepted.set(a.type, (accepted.get(a.type) ?? 0) + 1);
    kept.push(a);
    s = result.state;
    texts.push(...result.events.map(e => e.text));
    if (i % 12 === 11) snapshots.push(s);
  }
  return { final: s, texts, hits, snapshots, accepted };
}

/** Replays `prefix` then `a` from a fresh state; true when `a` still trips `check`. */
function reproduces(ctx: Ctx, seed: number, prefix: Action[], a: Action, check: string, strict: boolean): boolean {
  const rng = engineRng(seed);
  let s = fresh(ctx.def, ctx.sanityMax);
  for (const p of prefix) {
    if (strict) {
      const { result, findings } = step(ctx, s, p, rng);
      if (!result || findings.length) return false;
      if (result.ok) s = result.state;
    } else {
      let r: Result;
      try { r = apply(ctx.def, s, p, rng); } catch { return false; }
      if (r.ok) s = r.state;
    }
  }
  return step(ctx, s, a, rng).findings.some(f => f.check === check);
}

/** Delta-debugging over the prefix: drop chunks, then single actions, while the violation persists. */
function shrink(ctx: Ctx, h: Hit): { actions: Action[]; verified: boolean } {
  const ok = (p: Action[]) => reproduces(ctx, h.seed, p, h.action, h.check, false);
  if (!ok(h.prefix)) return { actions: [...h.prefix, h.action], verified: false };
  let cur = h.prefix;
  for (let chunk = Math.max(1, cur.length >> 1); ; chunk = Math.max(1, chunk >> 1)) {
    let changed = false;
    for (let i = 0; i < cur.length;) {
      const cand = [...cur.slice(0, i), ...cur.slice(i + chunk)];
      if (ok(cand)) { cur = cand; changed = true; } else i += chunk;
    }
    if (chunk === 1 && !changed) break;
  }
  // The shrunk prefix must itself be clean, or the repro would blame the wrong action.
  if (reproduces(ctx, h.seed, cur, h.action, h.check, true)) return { actions: [...cur, h.action], verified: true };
  return { actions: [...h.prefix, h.action], verified: reproduces(ctx, h.seed, h.prefix, h.action, h.check, true) };
}

interface Fuzz { ctx: Ctx; hits: Hit[]; accepted: Map<string, number>; snapshots: CharacterState[]; steps: number }

function fuzz(def: CharacterDef): Fuzz {
  const ctx: Ctx = { def, sanityMax: nums(def).sanityMax };
  const out: Fuzz = { ctx, hits: [], accepted: new Map(), snapshots: [], steps: 0 };
  const runs: [seed: number, steps: number, hostile?: number][] = [
    ...Array.from({ length: SEQUENCES }, (_, i): [number, number] => [i + 1, STEPS]),
    ...Array.from({ length: LONG_SEQUENCES }, (_, i): [number, number] => [100_001 + i, LONG_STEPS]),
    ...Array.from({ length: HOSTILE_SEQUENCES }, (_, i): [number, number, number] => [200_001 + i, STEPS, 0.5]),
  ];
  for (const [seed, steps, hostile] of runs) {
    const w = walk(ctx, seed, steps, hostile);
    out.steps += steps;
    out.hits.push(...w.hits);
    out.snapshots.push(...w.snapshots);
    for (const [k, v] of w.accepted) out.accepted.set(k, (out.accepted.get(k) ?? 0) + v);
  }
  return out;
}

/** The failure message for one invariant: each distinct violation (by action type), shrunk. */
function engineReport(f: Fuzz, check: string): string | null {
  const mine = f.hits.filter(h => h.check === check);
  if (!mine.length) return null;
  const groups = new Map<string, Hit[]>();
  for (const h of mine) groups.set(h.action.type, [...(groups.get(h.action.type) ?? []), h]);
  const lines = [`${f.ctx.def.short}: “${DESCRIPTIONS[check]}” broken in ${groups.size} distinct way(s), ${mine.length} hit(s) over ${f.steps} steps.`,
    `Replay each repro from fresh(def, nums(def).sanityMax), engine RNG seeded((seed ^ 0x${ENGINE_SALT.toString(16)}) >>> 0).`];
  for (const [type, hs] of [...groups].sort((x, y) => y[1].length - x[1].length)) {
    const best = hs.reduce((b, h) => (h.prefix.length < b.prefix.length ? h : b));
    const { actions, verified } = shrink(f.ctx, best);
    lines.push('',
      `• via ${type}: ${hs.length} hit(s); shortest at seed ${best.seed}, step ${best.step} (prefix ${best.prefix.length} kept actions, shrunk to ${actions.length - 1})${verified ? '' : ' — replay from fresh did not reproduce; rerun the seed'}`,
      `  ${best.detail}`,
      ...actions.map(a => `    ${lit(a)}`));
  }
  return lines.join('\n');
}

// ── Restore fuzz ────────────────────────────────────────────────────

const GARBAGE: unknown[] = [
  null, undefined, true, 0, -1, -1e9, 1e12, 1e300, NaN, Infinity, -Infinity, 1.5, '', 'x', 'shield', 'cannon', 'inventory:gear-wand',
  [], {}, [1, 2, 3], { id: 'prone', endsAt: null }, 'x'.repeat(100_000), Array.from({ length: 5000 }, (_, i) => i),
];

/** A save as parsed JSON: untyped on purpose. */
type Raw = Record<string, any>;

/** Targeted inconsistencies a hand-edited or stale save could contain. */
function semantic(def: CharacterDef): [string, (s: Raw) => void][] {
  const conc = def.spells.find(x => x.conc)!;
  const plain = def.spells.find(x => !x.conc && x.level > 0)!;
  const twoHanded = def.handItems.find(h => h.hands === 2);
  const oneHanded = def.handItems.find(h => h.hands === 1 && !h.worn)!;
  const backed = def.handItems.find(h => h.hands === 1 && h.inventoryId && !h.worn);
  const fx = (id: string, endsAt: number | null) => ({ id, name: 'Old effect', tag: 'custom', startedAt: 0, endsAt });
  const list: [string, (s: Raw) => void][] = [
    ['exhaustion 6 at full HP', s => { s['exhaustion'] = 6; }],
    ['dead with HP left', s => { s['death'] = { s: 0, f: 0, stable: false, dead: true, wakesAt: null }; }],
    ['concentrating on a spell that doesn’t exist', s => { s['conc'] = { spell: 'Wish', slot: 9, startedAt: 0, endsAt: null, target: null }; }],
    ['concentrating on a non-concentration spell', s => { s['conc'] = { spell: plain.name, slot: plain.level, startedAt: s['clock'].now, endsAt: null, target: null }; }],
    ['concentrating while stunned', s => { s['conc'] = { spell: conc.name, slot: conc.level, startedAt: s['clock'].now, endsAt: null, target: null }; s['conditions'] = [{ id: 'stunned', endsAt: null }]; }],
    ['concentrating at 0 HP', s => { s['hp'] = 0; s['conc'] = { spell: conc.name, slot: conc.level, startedAt: s['clock'].now, endsAt: null, target: null }; }],
    ['concentration slot above the slot table', s => { s['conc'] = { spell: conc.name, slot: 9, startedAt: s['clock'].now, endsAt: null, target: null }; }],
    ['concentration that already ran out', s => { s['conc'] = { spell: conc.name, slot: conc.level, startedAt: 0, endsAt: s['clock'].now - 60, target: null }; }],
    ['an effect that already ended', s => { s['effects'] = [fx('fx-old', s['clock'].now - 60)]; }],
    ['a condition that already ended', s => { s['conditions'] = [{ id: 'poisoned', endsAt: s['clock'].now - 60 }]; }],
    ['two effects with the same id', s => { s['effects'] = [fx('fx-1', null), fx('fx-1', null)]; }],
    ['two tinkerings with the same id', s => { s['tinkered'] = [{ id: 't', text: 'a', at: 0 }, { id: 't', text: 'b', at: 0 }]; }],
    ['negative clock', s => { s['clock'] = { now: -500, lastLongRest: -1, lastLongRestEnd: null }; }],
    ['clock past the restore cap', s => { s['clock'] = { now: 1e12, lastLongRest: null, lastLongRestEnd: null }; }],
    ['a readied spell with no concentration', s => { s['readied'] = { trigger: 't', response: 'r', attack: false, spell: conc.name, at: s['clock'].now }; s['conc'] = null; }],
    ['readied concentration with no readied action', s => { s['conc'] = { spell: conc.name, slot: conc.level, startedAt: s['clock'].now, endsAt: s['clock'].now + 6, target: null, readied: true }; s['readied'] = null; }],
    ['a stale readied action', s => { s['readied'] = { trigger: 't', response: 'r', attack: false, spell: null, at: s['clock'].now - 600 }; }],
    ['death save due while conscious', s => { s['combat'] = { ...freshCombat(s['clock'].now), round: 1, turn: true, deathSaveDue: true }; }],
    ['a short rest open in combat', s => { s['combat'] = freshCombat(s['clock'].now); s['rest'] = { kind: 'short', startedAt: s['clock'].now, song: null, songUsed: false, spent: 0, healed: 0 }; }],
    ['stable past the wake-up time', s => { s['hp'] = 0; s['death'] = { s: 0, f: 0, stable: true, dead: false, wakesAt: s['clock'].now - 1 }; }],
    ['stable without a wake-up time', s => { s['hp'] = 0; s['death'] = { s: 0, f: 0, stable: true, dead: false, wakesAt: null }; }],
    ['an item at quantity 0', s => { s['inventory'][0].quantity = 0; }],
    ['unconscious while holding a weapon', s => { s['hp'] = 0; s['conditions'] = [{ id: 'unconscious', endsAt: null, source: 'dying' }]; s['hands'] = { left: null, right: oneHanded.id }; }],
    ['grappling while paralyzed', s => { s['grappling'] = { target: 'ogre', dragging: false }; s['conditions'] = [{ id: 'paralyzed', endsAt: null }]; }],
    ['hands point at an unknown item', s => { s['hands'] = { left: 'vorpal-sword', right: 'inventory:item-404' }; }],
    ['a temp-HP source with 0 temp', s => { s['temp'] = 0; s['tempSource'] = 'Heroism'; }],
    ['3 death saves of each kind at 0 HP', s => { s['hp'] = 0; s['death'] = { s: 3, f: 3, stable: false, dead: false, wakesAt: null }; }],
    ['a prepared list of a known caster', s => { s['prepared'] = def.spells.filter(x => x.level > 0).map(x => x.name); }],
    ['110 effects', s => { s['effects'] = Array.from({ length: 110 }, (_, i) => fx(`fx-${i}`, null)); }],
    ['a huge prompt', s => { s['notes'] = 'x'.repeat(100_000); s['inventory'] = Array.from({ length: 400 }, (_, i) => ({ id: `i${i}`, name: `thing ${i}`, quantity: 1, notes: '' })); }],
    ['extra unknown fields', s => { s['wizardry'] = { level: 99 }; s['hp'] = 1; }],
  ];
  if (twoHanded) list.push(['a two-handed item in one hand', s => { s['hands'] = { left: twoHanded.id, right: null }; }]);
  if (backed) list.push(['holding an item whose inventory line is gone', s => { s['hands'] = { left: null, right: backed.id }; s['inventory'] = s['inventory'].filter((i: Raw) => i['id'] !== backed.inventoryId); }]);
  if (def.cannon) {
    const max = cannonMax(def);
    list.push(
      ['a cannon whose hour is up', s => { s['cannon'] = { form: 'flame', size: 'small', legs: true, hp: max, temp: 0, createdAt: 0, endsAt: s['clock'].now - 1, inRange: true }; }],
      ['a tiny cannon in both hands', s => { s['cannon'] = { form: 'flame', size: 'tiny', legs: true, hp: max, temp: 0, createdAt: s['clock'].now, endsAt: s['clock'].now + 60, inRange: true }; s['hands'] = { left: 'cannon', right: 'cannon' }; }],
      ['a cannon with 5000 temp HP', s => { s['cannon'] = { form: 'protector', size: 'small', legs: true, hp: max, temp: 5000, createdAt: s['clock'].now, endsAt: s['clock'].now + 60, inRange: true }; }],
    );
  }
  return list;
}

interface Corruption { label: string; group: string; apply: (s: Raw) => void }

function randomCorruption(g: Gen, base: Raw): Corruption {
  // Choose a path into the save, then plant garbage at its end.
  const keys: string[] = [];
  let node: Raw = base;
  for (;;) {
    const ks = Object.keys(node);
    const k = ks.length ? g.pick(ks) : '0';
    keys.push(k);
    const child = node[k];
    if (child && typeof child === 'object' && g.chance(0.55)) { node = child; continue; }
    break;
  }
  const value = g.pick(GARBAGE);
  return {
    label: `state.${keys.join('.')} = ${lit(value)}`,
    group: `garbage in ${keys[0]}`,
    apply: s => {
      let n: Raw = s;
      for (const k of keys.slice(0, -1)) { if (!n[k] || typeof n[k] !== 'object') return; n = n[k]; }
      const last = keys[keys.length - 1];
      if (value === undefined) delete n[last]; else n[last] = typeof value === 'object' && value !== null ? structuredClone(value) : value;
    },
  };
}

interface RestoreHit { check: string; detail: string; corruption: Corruption; base: string; fresh: string | null }

function restoreFindings(ctx: Ctx, raw: unknown): Finding[] {
  let out: CharacterState;
  try { out = restore(ctx.def, raw, ctx.sanityMax); } catch (e) { return [{ check: 'restore-never-throws', detail: errText(e) }]; }
  return runChecks(ctx, out, out, null);
}

function fuzzRestore(f: Fuzz): RestoreHit[] {
  const { ctx } = f;
  const g = new Gen(seeded(424242));
  const targeted = semantic(ctx.def).map(([label, fn]): Corruption => ({ label, group: label, apply: fn }));
  const bases = f.snapshots.length ? f.snapshots : [fresh(ctx.def, ctx.sanityMax)];
  const hits: RestoreHit[] = [];
  const freshRaw = () => structuredClone(fresh(ctx.def, ctx.sanityMax)) as unknown as Raw;
  const tryOn = (raw: Raw, c: Corruption) => { try { c.apply(raw); } catch { return []; } return restoreFindings(ctx, raw); };
  for (let i = 0; i < RESTORE_CASES; i++) {
    const bi = g.int(0, bases.length - 1);
    const raw = structuredClone(bases[bi]) as unknown as Raw;
    const c = i < targeted.length * 2 ? targeted[i % targeted.length] : g.chance(0.4) ? g.pick(targeted) : randomCorruption(g, raw);
    const found = tryOn(raw, c);
    const onFresh = found.length ? tryOn(freshRaw(), c) : [];
    for (const fd of found) hits.push({ ...fd, corruption: c, base: `walk snapshot #${bi}`, fresh: onFresh.find(x => x.check === fd.check)?.detail ?? null });
  }
  // Also restore every targeted corruption on a plain fresh save and on a minimal { v: 1 }.
  for (const c of targeted) for (const fd of tryOn(freshRaw(), c)) hits.push({ ...fd, corruption: c, base: 'fresh', fresh: fd.detail });
  for (const fd of restoreFindings(ctx, { v: 1 })) hits.push({ ...fd, corruption: { label: '{ v: 1 }', group: '{ v: 1 }', apply: () => {} }, base: 'minimal', fresh: fd.detail });
  return hits;
}

function restoreReport(def: CharacterDef, hits: RestoreHit[], check: string): string | null {
  const mine = hits.filter(h => h.check === check);
  if (!mine.length) return null;
  const groups = new Map<string, RestoreHit[]>();
  for (const h of mine) groups.set(h.corruption.group, [...(groups.get(h.corruption.group) ?? []), h]);
  const lines = [`${def.short}: restore() output breaks “${DESCRIPTIONS[check] ?? 'restore() never throws'}” in ${groups.size} distinct way(s).`];
  for (const [group, hs] of groups) {
    const best = hs.find(h => h.fresh !== null) ?? hs[0];
    lines.push('', `• ${group} (${hs.length} case(s))`, `  corrupt: ${best.corruption.label}`,
      `  on: ${best.fresh !== null ? 'structuredClone(fresh(def, sanityMax))' : `${best.base} (doesn’t reproduce on a fresh save)`}`, `  ${best.fresh ?? best.detail}`);
  }
  return lines.join('\n');
}

// ── Tests ───────────────────────────────────────────────────────────

describe.each([ARTIFICER, BARD])('fuzz: $short as a state machine', def => {
  let f: Fuzz;
  let restoreHits: RestoreHit[];
  beforeAll(() => {
    f = fuzz(def);
    restoreHits = fuzzRestore(f);
  }, 60_000);

  it('fresh() satisfies every invariant', () => {
    const ctx: Ctx = { def, sanityMax: nums(def).sanityMax };
    const s = fresh(def, ctx.sanityMax);
    expect(runChecks(ctx, s, s, null)).toEqual([]);
  });

  it.each(ENGINE_CHECKS)('invariant %s', check => {
    const msg = engineReport(f, check);
    if (msg) expect.fail(msg);
  });

  it('the walk reaches every action type the character can use', () => {
    const impossible = impossibleFor(def);
    const missing = ALL_TYPES.filter(t => !impossible.has(t) && !f.accepted.get(t));
    const counts = ALL_TYPES.map(t => `${t} ${f.accepted.get(t) ?? 0}`).join(', ');
    expect(missing, `never accepted: ${missing.join(', ')}\naccepted per type: ${counts}`).toEqual([]);
  });

  it('is deterministic: the same seed gives the same final state and events', () => {
    const ctx: Ctx = { def, sanityMax: nums(def).sanityMax };
    for (let seed = 1; seed <= DETERMINISM_SEEDS; seed++) {
      const a = walk(ctx, seed, STEPS), b = walk(ctx, seed, STEPS);
      const d = diff(a.final, b.final);
      if (d) expect.fail(`seed ${seed}: ${d}`);
      expect(b.texts, `seed ${seed}`).toEqual(a.texts);
    }
  });

  describe('restore() of corrupted saves', () => {
    it.each(['restore-never-throws', ...Object.keys(CHECKS)])('restored state satisfies %s', check => {
      const msg = restoreReport(def, restoreHits, check);
      if (msg) expect.fail(msg);
    });
  });
});
