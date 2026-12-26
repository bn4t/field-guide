/**
 * The rules engine: apply(def, state, action) → new state + events.
 *
 * Pure and deterministic given an RNG. Every rule that depends on time
 * runs off `state.clock.now` (seconds): durations, turn boundaries, rests,
 * the one-long-rest-per-24-hours limit, waking up after stabilising.
 */
import { ABILITIES, Ability, CONDITIONS, Condition, DAY, HOUR, MINUTE, ROUND, formatClock, formatDuration, ordinal, signed } from './core';
import { CharacterDef, ITEM_TAGS, ItemTag, SpellDef } from './defs';
import { Rng, defaultRng, roll } from './dice';
import {
  attackBonus, bonusSpellConflict, canAct, cannonMax, cannonToolsReady, damageTaken, focusReady, guessTags, handItem, handItems, hasFreeHand,
  hpMax, incapacitated, isCastable, isDead, isDying, longRestIn, lowestSlot, moveRemaining, nums, prepareWindowOpen, preparedLimit, rollAdvice, saveBonus, speed, spell as findSpell,
  stabilizeKit, toolsReady,
} from './derive';
import { CAPS, DIE, normalize } from './normalize';
import { ActiveCondition, CharacterState, Effect, EffectMods, TurnBound, freshCombat, validMods } from './state';

/** Restore keeps at most this many satchel entries; the engine refuses past it so a save never truncates. */
export const MAX_ITEMS = 300;
const validTags = (tags: readonly string[]): ItemTag[] => [...new Set(tags.filter((t): t is ItemTag => (ITEM_TAGS as readonly string[]).includes(t)))];

export type Terrain = 'normal' | 'difficult' | 'crawl' | 'crawl-difficult' | 'climb' | 'climb-difficult' | 'swim' | 'swim-difficult' | 'squeeze';
export type Hand = 'left' | 'right';
export type Via = 'free' | 'action';
export type CombatActionKind = 'dash' | 'disengage' | 'dodge' | 'help' | 'hide' | 'search' | 'use-object' | 'improvise' | 'stabilize-other' | 'grapple' | 'shove' | 'escape';

export type Action =
  // Health
  /**
   * Damage you take. With `damageType`, resistance, immunity and vulnerability apply. `melee5`: a melee hit from
   * within 5 ft (a crit while you're unconscious or paralyzed). `reduceMax`: your HP maximum drops by the damage too (life drain).
   */
  | { type: 'damage'; amount: number; crit?: boolean; source?: string; damageType?: string; melee5?: boolean; reduceMax?: boolean }
  | { type: 'heal'; amount: number; source?: string }
  /** Temporary HP don't stack (PHB p.198): you keep the higher by default, or choose with `keep`. */
  | { type: 'gainTemp'; amount: number; source?: string; keep?: 'old' | 'new' }
  /** In combat a death save is rolled when your turn starts; `force` records one anyway (a correction). */
  | { type: 'deathSave'; natural: number; force?: boolean; bonus?: number }
  | { type: 'stabilized'; source?: string }
  | { type: 'revive'; hp?: number; source?: string }
  | { type: 'concSave'; success: boolean }
  | { type: 'dropConcentration' }
  | { type: 'setExhaustion'; level: number }
  /**
   * Gain or end a condition. `until` ends it at one of your turn boundaries, `save` repeats a save to end it at the start
   * or end of each of your turns, `endsOn` ends it early. `magicalSleep`: the unconsciousness is magical sleep (Sleep).
   */
  | { type: 'toggleCondition'; condition: Condition; durationSec?: number | null; source?: string; until?: TurnBound; save?: ActiveCondition['save']; endsOn?: ActiveCondition['endsOn']; magicalSleep?: boolean }
  /** The result of a repeat save against a condition (Hold Person at the end of your turn). */
  | { type: 'conditionSave'; condition: Condition; success: boolean }
  | { type: 'setInspiration'; value: boolean }
  // Spells and features
  | { type: 'cast'; spell: string; slot?: number; ritual?: boolean; target?: 'self' | 'other'; readied?: { trigger: string } }
  | { type: 'releaseReadied' }
  | { type: 'useResource'; resource: string; use: string; target?: string; includeSelf?: boolean }
  | { type: 'flashOfGenius'; target: string }
  | { type: 'togglePrepared'; spell: string; force?: boolean }
  | { type: 'setPrepared'; spells: string[]; force?: boolean }
  // Combat
  | { type: 'startCombat'; surprised?: boolean; songFace?: number }
  | { type: 'setInitiative'; value: number }
  | { type: 'startTurn' }
  | { type: 'endTurn' }
  | { type: 'endCombat' }
  | { type: 'move'; feet: number; terrain?: Terrain }
  | { type: 'standUp' }
  | { type: 'dropProne' }
  | { type: 'combatAction'; kind: CombatActionKind; text?: string; success?: boolean; consume?: string; useKit?: boolean; escapeFrom?: 'grappled' | 'restrained' }
  /**
   * One attack. In combat the first opens the Attack action (Extra Attack gives more attacks in it). `thrown` throws a
   * thrown weapon (it leaves your hand); `offhand` is the bonus-action attack of two-weapon fighting (PHB p.195).
   */
  | { type: 'attack'; attack: string; opportunity?: boolean; thrown?: boolean; offhand?: boolean }
  /** Ready an action. A readied attack can name its `weapon` (an attack id), so releasing it checks the weapon and ammunition. */
  | { type: 'ready'; trigger: string; response: string; attack?: boolean; weapon?: string }
  /** Cover you're behind (PHB p.196), and whether a hostile creature is within 5 ft (ranged attacks have disadvantage). */
  | { type: 'setCover'; cover: 'half' | 'three-quarters' | null }
  | { type: 'setEngaged'; engaged: boolean }
  | { type: 'useTurn'; kind: 'action' | 'bonus' | 'reaction'; label: string }
  | { type: 'objectInteraction'; text: string }
  | { type: 'releaseGrapple' }
  | { type: 'setDragging'; dragging: boolean }
  | { type: 'setHidden'; hidden: boolean }
  // Hands and inventory
  /**
   * Draw an item into a hand. With `swap`, whatever that hand (or, for a two-handed item, the hands) holds is
   * stowed in the same motion: one weapon switch, one free object interaction per turn (house rule: free stow + draw).
   */
  | { type: 'equip'; hand: Hand; item: string; via?: Via; swap?: boolean }
  | { type: 'stow'; hand: Hand; via?: Via }
  | { type: 'drop'; hand: Hand }
  /** Pick up something you dropped or threw: an object interaction, into a free hand. */
  | { type: 'pickUp'; item: string; hand?: Hand; via?: Via }
  | { type: 'addItem'; name: string; quantity?: number; notes?: string; tags?: ItemTag[] }
  | { type: 'updateItem'; id: string; name?: string; quantity?: number; notes?: string; tags?: ItemTag[] }
  | { type: 'removeItem'; id: string }
  // Eldritch Cannon
  /** Build the cannon: the free build first, else a spell slot (`slot` picks its level; default the lowest). */
  | { type: 'buildCannon'; form: 'ballista' | 'flame' | 'protector'; size?: 'small' | 'tiny'; legs?: boolean; slot?: number }
  | { type: 'activateCannon'; move?: boolean; protect?: { amount: number; self: boolean } }
  | { type: 'damageCannon'; amount: number; damageType?: string }
  | { type: 'healCannon'; amount: number }
  | { type: 'dismissCannon' }
  | { type: 'cannonRange'; inRange: boolean }
  // Magical Tinkering
  | { type: 'tinker'; text: string }
  | { type: 'untinker'; id: string }
  // Time and rest
  | { type: 'advance'; seconds: number; reason?: string; songFace?: number }
  /** Track an effect. `mods` make it count (Bless: +1d4 to attacks and saves); `until` also ends it at a turn boundary. */
  | { type: 'addEffect'; name: string; seconds: number | null; note?: string; mods?: EffectMods; until?: 'start-of-turn' | 'end-of-turn' }
  | { type: 'removeEffect'; id: string }
  | { type: 'shortRest'; song?: string | null }
  | { type: 'spendHitDie'; face?: number }
  | { type: 'finishRest'; songFace?: number }
  | { type: 'longRest'; force?: boolean; fed?: boolean }
  | { type: 'recoverAmmo'; resource: string }
  // Misc
  | { type: 'setSanity'; value: number }
  | { type: 'setNotes'; text: string }
  // Edit mode: direct corrections, clamped but without play rules
  | { type: 'edit'; field: 'hp' | 'temp' | 'hitDice' | 'exhaustion' | 'sanity'; value: number }
  | { type: 'editSlots'; level: number; value: number }
  | { type: 'editResource'; resource: string; value: number }
  | { type: 'editDeath'; s: number; f: number }
  | { type: 'editTurn'; field: 'action' | 'bonus' | 'reaction' | 'object' | 'draw' | 'stow'; used: boolean }
  | { type: 'editMove'; spent: number }
  | { type: 'editCannon'; hp?: number; temp?: number; remainingSec?: number }
  | { type: 'editClock'; now: number }
  | { type: 'editEffect'; id: string; remainingSec: number | null };

export type EventKind = 'hp' | 'death' | 'conc' | 'cast' | 'resource' | 'combat' | 'turn' | 'time' | 'rest' | 'effect' | 'condition' | 'item' | 'cannon' | 'note' | 'edit';

export interface GameEvent {
  kind: EventKind; text: string; at: number; tone?: 'good' | 'bad' | 'info';
  /** Wording for a prospective event inside a time or rest preview. */
  preview?: string;
  /** Structured facts for recaps, so nothing has to parse the text: set on the event that ends a fight. */
  fight?: { rounds: number };
  /** Hit points actually lost or regained by this event (after resistance and temporary HP; healing capped at the maximum). */
  hp?: { damage?: number; healed?: number; type?: string };
}

/** Why the engine refused: lets the UI react without reading the message. */
export type RefusalCode =
  | 'rule' | 'invalid-input' | 'unknown' | 'dead' | 'incapacitated' | 'not-your-turn' | 'surprised'
  | 'used:action' | 'used:bonus' | 'used:reaction' | 'used:object' | 'needs-free-hand' | 'needs-action' | 'needs-focus'
  | 'no-slot' | 'no-resource' | 'no-ammo' | 'not-in-combat' | 'prepare-window' | 'long-rest-too-soon' | 'long-rest-no-hp' | 'internal';
export interface EngineRoll { label: string; detail: string; total: number; physical?: boolean }

export interface Result {
  ok: boolean;
  state: CharacterState;
  events: GameEvent[];
  /** Engine-made rolls (hit dice, Song of Rest, waking up), for the dice tray. */
  rolls: EngineRoll[];
  /** One-line instruction for the player. */
  notice?: string;
  error?: string;
  /** Always set on a refusal. */
  code?: RefusalCode;
}

class Refusal extends Error {
  constructor(message: string, readonly code: RefusalCode = 'rule') { super(message); }
}

const clean = (text: string | undefined, max: number) => (text ?? '').trim().slice(0, max).trim();

/** A transaction over a cloned state. */
class Tx {
  readonly events: GameEvent[] = [];
  readonly rolls: EngineRoll[] = [];
  notice: string | undefined;
  constructor(readonly def: CharacterDef, readonly s: CharacterState, readonly rng: Rng) {}

  refuse(message: string, code: RefusalCode = 'rule'): never { throw new Refusal(message, code); }
  /** Log an event. `extra.at` stamps it at another time (an expiry at its real end time, inside a long skip). */
  log(kind: EventKind, text: string, tone?: GameEvent['tone'], extra?: Partial<Pick<GameEvent, 'fight' | 'hp' | 'at' | 'preview'>>): void {
    this.events.push({ kind, text, at: this.s.clock.now, ...(tone ? { tone } : {}), ...extra });
  }
  id(prefix: string): string { return `${prefix}-${this.s.seq++}`; }
  get who(): string { return this.def.short; }

  amount(n: number, label = 'Amount', max = 9999): number {
    if (typeof n !== 'number' || !Number.isFinite(n) || Math.floor(n) < 1 || n > max) this.refuse(`${label} must be a whole number from 1 to ${max}.`, 'invalid-input');
    return Math.floor(n);
  }

  /** A whole number for a correction: refused when it isn't a number at all, clamped to the range otherwise. */
  whole(n: number, lo: number, hi: number, label = 'Value'): number {
    if (typeof n !== 'number' || !Number.isFinite(n)) this.refuse(`${label} must be a number.`, 'invalid-input');
    return Math.max(lo, Math.min(hi, Math.floor(n)));
  }

  requireAct(what = 'do that'): void {
    if (isDead(this.s)) this.refuse(`${this.who} is dead.`, 'dead');
    if (!canAct(this.s)) this.refuse(`${this.who} is ${this.s.hp <= 0 ? 'unconscious' : 'incapacitated'} and can’t ${what}.`, 'incapacitated');
  }

  /** Spend part of the action economy. Outside combat nothing is tracked. */
  spend(kind: 'action' | 'bonus' | 'reaction', label: string): void {
    const c = this.s.combat;
    if (!c) return;
    if (kind !== 'reaction' && !c.turn) this.refuse(kind === 'action' ? 'It isn’t your turn. Ready an action if you want to act on someone else’s turn.' : 'Bonus actions happen on your own turn.', 'not-your-turn');
    if (c.surprised && kind !== 'reaction' && c.turn) this.refuse('You’re surprised: no actions or movement on your first turn.', 'surprised');
    if (c.surprised && kind === 'reaction') this.refuse('You’re surprised: no reactions until your first turn ends.', 'surprised');
    if (c[kind]) this.refuse(`Your ${kind === 'bonus' ? 'bonus action' : kind} is already used${kind === 'reaction' ? ' this round' : ' this turn'}.`, `used:${kind}`);
    c[kind] = true;
    if (kind === 'action') c.lastAction = label;
    if (kind === 'bonus') c.lastBonus = label;
    if (kind === 'reaction') c.lastReaction = label;
  }

  addCondition(id: Condition, endsAt: number | null = null, source?: string, more: Pick<ActiveCondition, 'until' | 'save' | 'endsOn'> = {}): void {
    const existing = this.s.conditions.find(c => c.id === id);
    if (existing) {
      // The longer of the two lasts; a new repeat save or early end replaces the old one.
      if (endsAt === null || (existing.endsAt !== null && endsAt > existing.endsAt)) existing.endsAt = endsAt;
      if (endsAt === null && !more.until) delete existing.until;
      Object.assign(existing, more);
      return;
    }
    this.s.conditions.push({ id, endsAt, ...(source ? { source } : {}), ...more });
    this.afterConditionChange();
  }

  /** End conditions that end early on this (Sleep on damage, Invisibility on an attack or a spell). */
  endConditionsOn(trigger: 'damage' | 'attack' | 'cast'): void {
    const gone = this.s.conditions.filter(c => c.endsOn?.includes(trigger));
    if (!gone.length) return;
    this.s.conditions = this.s.conditions.filter(c => !gone.includes(c));
    const why = trigger === 'damage' ? 'you took damage' : trigger === 'attack' ? 'you attacked' : 'you cast a spell';
    for (const c of gone) this.log('condition', `${label(c.id)} ended: ${why}.`);
  }

  removeCondition(id: Condition): boolean {
    const before = this.s.conditions.length;
    this.s.conditions = this.s.conditions.filter(c => c.id !== id);
    return this.s.conditions.length !== before;
  }

  /** Becoming incapacitated ends concentration, Dodge and grapples you maintain. */
  afterConditionChange(): void {
    if (incapacitated(this.s)) {
      if (this.s.conc) this.endConc('incapacitated');
      this.dropEffects(e => e.tag === 'dodge');
      if (this.s.grappling) { this.s.grappling = null; this.log('combat', 'Grapple released: you are incapacitated.'); }
      if (this.s.readied) this.s.readied = null;
    } else if (speed(this.def, this.s) === 0) {
      this.dropEffects(e => e.tag === 'dodge');
    }
  }

  dropEffects(pred: (e: Effect) => boolean, reason?: string, at?: (e: Effect) => number): void {
    const gone = this.s.effects.filter(pred);
    if (!gone.length) return;
    this.s.effects = this.s.effects.filter(e => !pred(e));
    for (const e of gone) this.log('effect', `${e.name} ended${reason ? ` (${reason})` : ''}.`, undefined, at ? { at: at(e), preview: `${e.name} ends.` } : undefined);
  }

  addEffect(e: Omit<Effect, 'id' | 'startedAt'>): Effect {
    const fx: Effect = { id: this.id('fx'), startedAt: this.s.clock.now, ...e };
    this.s.effects.push(fx);
    return fx;
  }

  endConc(reason: string, quiet = false): void {
    const c = this.s.conc;
    if (!c) return;
    this.s.conditions = this.s.conditions.filter(x => x.source !== `spell:${c.spell}`);
    this.s.conc = null;
    if (this.s.tempSource === c.spell && this.s.temp > 0) { this.s.temp = 0; this.s.tempSource = null; this.log('hp', `Lost the temporary HP from ${c.spell}.`, undefined, { preview: `You lose the temporary HP from ${c.spell}.` }); }
    this.s.concSaves = [];
    if (this.s.readied?.spell === c.spell) {
      this.s.readied = null;
      this.log('conc', `The readied ${c.spell} dissipated; its slot stays spent.`, 'bad');
    }
    if (!quiet) this.log('conc', `Concentration on ${c.spell} ended (${reason}).`, reason.startsWith('duration') ? 'info' : 'bad', {
      preview: `Concentration on ${c.spell} ends${reason === 'you fell asleep' ? ' when you fall asleep' : ''}.`,
    });
  }

  /** Your own Invisibility ends when you attack or cast a spell. */
  endSelfInvisibility(reason: string): void {
    const c = this.s.conc;
    if (!c || c.target !== 'self') return;
    const sp = findSpell(this.def, c.spell);
    if (sp?.selfInvisible) this.endConc(reason);
  }

  // ── Time ──────────────────────────────────────────────────────────

  advance(seconds: number, reason?: string): void {
    if (seconds <= 0) return;
    const s = this.s;
    const from = s.clock.now;
    s.clock.now = from + Math.round(seconds);
    const now = s.clock.now;
    if (reason) this.log('time', `${formatDuration(seconds)} passed: ${reason} (${formatClock(now)}).`);
    // Each expiry is logged at the moment it happened, not at the end of the skip.
    const at = (t: number | null) => ({ at: Math.min(now, Math.max(from, t ?? now)) });
    if (s.conc && s.conc.endsAt !== null && s.conc.endsAt <= now) {
      const ends = s.conc.endsAt;
      const before = this.events.length;
      this.endConc(s.conc.readied ? 'the readied spell wasn’t released in time' : 'duration ran out');
      for (const e of this.events.slice(before)) e.at = at(ends).at;
    }
    this.dropEffects(e => e.endsAt !== null && e.endsAt <= now, 'duration ran out', e => at(e.endsAt).at);
    const expired = s.conditions.filter(c => c.endsAt !== null && c.endsAt <= now);
    if (expired.length) {
      s.conditions = s.conditions.filter(c => !expired.includes(c));
      for (const c of expired) this.log('condition', `${label(c.id)} ended.`, undefined, { ...at(c.endsAt), preview: `${label(c.id)} ends.` });
    }
    if (s.cannon && s.cannon.endsAt <= now) {
      const ends = s.cannon.endsAt;
      this.clearCannon();
      this.log('cannon', `${this.def.cannon?.name ?? 'The cannon'} vanished: its hour is up.`, undefined, { ...at(ends), preview: `${this.def.cannon?.name ?? 'The cannon'} disappears.` });
    }
    if (s.readied && now - s.readied.at >= ROUND) s.readied = null;
    if (s.hp === 0 && s.death.stable && s.death.wakesAt !== null && s.death.wakesAt <= now && !isDead(s)) {
      const woke = s.death.wakesAt;
      s.hp = 1;
      s.death = { s: 0, f: 0, stable: false, dead: false, wakesAt: null };
      s.conditions = s.conditions.filter(c => !(c.id === 'unconscious' && c.source === 'dying'));
      this.log('death', `${this.who} regained 1 HP and woke up after being stable.`, 'good', { ...at(woke), hp: { healed: 1 }, preview: `${this.who} wakes up with 1 HP.` });
    }
  }

  clearCannon(): void {
    if (this.s.hands.left === 'cannon') this.s.hands.left = null;
    if (this.s.hands.right === 'cannon') this.s.hands.right = null;
    this.s.cannon = null;
  }

  // ── Health ────────────────────────────────────────────────────────

  heal(amount: number, source?: string): void {
    const s = this.s;
    if (isDead(s)) this.refuse(`${this.who} is dead; healing can’t help.`);
    const max = hpMax(this.def, s);
    const before = s.hp;
    s.hp = Math.min(max, s.hp + amount);
    const healed = s.hp - before;
    if (before === 0 && s.hp > 0) {
      s.death = { s: 0, f: 0, stable: false, dead: false, wakesAt: null };
      s.conditions = s.conditions.filter(c => !(c.id === 'unconscious' && c.source === 'dying'));
      this.log('hp', `Healed ${healed}${source ? ` (${source})` : ''}: ${this.who} is conscious again at ${s.hp} HP. Still prone.`, 'good', { hp: { healed } });
      this.notice = `Back up at ${s.hp} HP. You’re prone: standing costs half your speed.`;
    } else {
      this.log('hp', healed ? `Healed ${healed}${source ? ` (${source})` : ''}: ${before} → ${s.hp} HP.` : `Already at full HP (${s.hp})${source ? `: ${source} healed nothing` : ''}.`, healed ? 'good' : 'info', { hp: { healed } });
    }
  }

  /** Temporary HP don't stack (PHB p.198): keep what you have or take the new ones — the higher unless `keep` says. */
  gainTemp(amount: number, source?: string, keep?: 'old' | 'new'): void {
    const before = this.s.temp;
    const take = keep === 'new' || (keep !== 'old' && amount > before);
    if (take) { this.s.temp = amount; this.s.tempSource = source ?? null; }
    this.log('hp', take
      ? `Temporary HP ${before} → ${this.s.temp}${source ? ` (${source})` : ''}${before ? ' (they don’t stack: the new ones replace the old)' : ''}.`
      : `Kept ${before} temporary HP; ${amount} doesn’t stack${amount > before ? ' (you chose the ones you had)' : ' and isn’t higher'}.`);
  }

  fallUnconscious(): void {
    const s = this.s;
    // Already unconscious for another reason (a timed effect): keep its end time; 0 HP keeps you down after it anyway.
    if (!s.conditions.some(c => c.id === 'unconscious')) this.addCondition('unconscious', null, 'dying');
    this.addCondition('prone');
    const dropped: string[] = [];
    for (const side of ['left', 'right'] as const) {
      const id = s.hands[side];
      if (!id) continue;
      const item = handItem(this.def, s, id);
      if (item?.worn) continue;
      if (s.hands.left === s.hands.right && side === 'right') { s.hands.right = null; continue; }
      dropped.push(item?.label ?? id);
      s.hands[side] = null;
      if (s.hands.left === id) s.hands.left = null;
      if (s.hands.right === id) s.hands.right = null;
    }
    s.hidden = false;
    if (dropped.length) this.log('item', `Dropped ${dropped.join(' and ')} on falling unconscious.`, 'bad');
  }

  setStable(): void {
    const d = this.rollDie(4, '1d4 hours until waking');
    this.s.death = { s: 0, f: 0, stable: true, dead: false, wakesAt: this.s.clock.now + d * HOUR };
  }

  rollDie(sides: number, label: string): number {
    const r = roll(`1d${sides}`, { rng: this.rng });
    if (!r) this.refuse(`Can’t roll a d${sides}.`, 'invalid-input');
    this.rolls.push({ label, detail: r.detail, total: r.total });
    return r.total;
  }

  die(text: string): void {
    const s = this.s;
    s.death = { ...s.death, dead: true, stable: false, wakesAt: null };
    s.hp = 0;
    if (s.conc) this.endConc('death', true);
    s.readied = null;
    s.grappling = null;
    this.log('death', text, 'bad');
    this.notice = `${text} Undo is available if that was a mistake.`;
  }
}

const label = (c: Condition) => CONDITIONS.find(x => x.id === c)?.name ?? c;

const MULT: Record<Terrain, number> = { normal: 1, difficult: 2, crawl: 2, 'crawl-difficult': 3, climb: 2, 'climb-difficult': 3, swim: 2, 'swim-difficult': 3, squeeze: 2 };

export function apply(def: CharacterDef, state: CharacterState, action: Action, rng: Rng = defaultRng): Result {
  const tx = new Tx(def, structuredClone(state), rng);
  try {
    run(tx, action);
    normalize(def, tx.s);
    return { ok: true, state: tx.s, events: tx.events, rolls: tx.rolls, ...(tx.notice ? { notice: tx.notice } : {}) };
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, state, events: [], rolls: [], error: e.message, code: e.code };
    // An engine bug must never corrupt a save or crash the app: report it and leave the state as it was.
    console.error('Field Guide engine error', action, e);
    return { ok: false, state, events: [], rolls: [], error: 'Something went wrong working that out, so nothing changed. Undo history is safe.', code: 'internal' };
  }
}

function run(tx: Tx, a: Action): void {
  const { def, s } = tx;
  const n = nums(def);
  switch (a.type) {
    // ── Health ──────────────────────────────────────────────────────
    case 'damage': {
      const rolled = tx.amount(a.amount, 'Damage');
      if (isDead(s)) tx.refuse(`${tx.who} is already dead.`, 'dead');
      const type = a.damageType ? clean(a.damageType, 20).toLowerCase() : undefined;
      // Resistance, immunity and vulnerability first (PHB p.197), then temporary HP.
      const taken = damageTaken(def, s, rolled, type);
      const amount = taken.amount;
      const src = a.source ? ` from ${clean(a.source, 60)}` : '';
      const typed = type ? ` ${type}` : '';
      const why = taken.note && amount !== rolled ? ` (${rolled}, ${taken.note})` : taken.note ? ` (${taken.note})` : '';
      if (amount === 0) { tx.log('hp', `No damage${src}: ${tx.who} is ${taken.note ?? 'unharmed'}.`, 'good', { hp: { damage: 0, ...(type ? { type } : {}) } }); return; }
      // Anything that ends when you take damage ends now (Sleep, a charm that breaks on harm).
      tx.endConditionsOn('damage');
      const max = hpMax(def, s);
      const absorbed = Math.min(s.temp, amount);
      s.temp -= absorbed;
      const through = amount - absorbed;
      if (s.temp === 0) s.tempSource = null;
      const data = { hp: { damage: through, ...(type ? { type } : {}) } };
      // Unconscious or paralyzed: a hit from an attacker within 5 ft is a critical hit (PHB appendix A).
      const helpless = s.conditions.some(c => c.id === 'unconscious' || c.id === 'paralyzed');
      const crit = !!a.crit || (!!a.melee5 && helpless);
      if (a.reduceMax) {
        s.hpMaxReduction = Math.min(def.hpMax, (s.hpMaxReduction ?? 0) + amount);
        tx.log('hp', `HP maximum reduced by ${amount} until a long rest (now ${hpMax(def, s)}).`, 'bad');
        if (hpMax(def, s) <= 0) { tx.die(`${tx.who}’s HP maximum reached 0: ${tx.who} dies.`); return; }
      }
      if (s.hp === 0) {
        if (through >= max) { tx.die(`${through} damage at 0 HP is at least ${tx.who}’s HP maximum (${max}): instant death.`); return; }
        if (through === 0) { tx.log('hp', `Took ${amount}${typed} damage${src}${why}, all to temporary HP.`, 'bad', data); return; }
        const fails = crit ? 2 : 1;
        s.death = { ...s.death, f: Math.min(3, s.death.f + fails), stable: false, wakesAt: null };
        tx.log('death', `Took ${amount}${typed} damage${src}${why} at 0 HP${crit && !a.crit ? ' (a melee hit within 5 ft is a critical hit)' : ''}: ${fails} death save failure${fails > 1 ? 's' : ''} (${s.death.f}/3).`, 'bad', data);
        if (s.death.f >= 3) tx.die(`Three death save failures: ${tx.who} dies.`);
        return;
      }
      const before = s.hp;
      s.hp = Math.max(0, Math.min(hpMax(def, s), s.hp) - through);
      tx.log('hp', `Took ${amount}${typed} damage${src}${why}${absorbed ? ` (${absorbed} to temporary HP)` : ''}: ${before} → ${s.hp} HP.`, 'bad', data);
      if (s.hp === 0) {
        const overflow = through - before;
        if (overflow >= max) { tx.die(`Massive damage: ${overflow} left over after reaching 0 HP is at least ${tx.who}’s HP maximum (${max}). Instant death.`); return; }
        s.death = { s: 0, f: 0, stable: false, dead: false, wakesAt: null };
        if (s.conc) tx.endConc('dropped to 0 HP');
        tx.fallUnconscious();
        tx.afterConditionChange();
        s.grappling = null;
        s.readied = null;
        tx.notice = `${tx.who} is at 0 HP: unconscious and dying. Roll a death save at the start of each of your turns.`;
      } else if (s.conc) {
        const dc = Math.max(10, Math.floor(amount / 2));
        s.concSaves.push(dc);
        tx.notice = `Concentration on ${s.conc.spell}: CON save DC ${dc} (you add ${signed(n.saves.con)}).`;
      }
      return;
    }
    case 'heal': tx.heal(tx.amount(a.amount, 'Healing'), a.source ? clean(a.source, 60) : undefined); return;
    case 'gainTemp': {
      if (isDead(s)) tx.refuse(`${tx.who} is dead.`, 'dead');
      tx.gainTemp(tx.amount(a.amount, 'Temporary HP', CAPS.temp), a.source ? clean(a.source, 60) : undefined, a.keep);
      return;
    }
    case 'deathSave': {
      if (isDead(s)) tx.refuse(`${tx.who} is dead.`);
      if (s.hp > 0) tx.refuse('Death saves only happen at 0 HP.');
      if (s.death.stable) tx.refuse(`${tx.who} is stable and doesn’t roll death saves.`);
      const d = Math.floor(a.natural);
      if (!(d >= 1 && d <= 20)) tx.refuse('A death save is a plain d20: enter 1–20.', 'invalid-input');
      // In combat you roll one at the start of each of your turns (PHB p.197).
      if (s.combat && !s.combat.deathSaveDue && !a.force) tx.refuse('In combat you roll a death save at the start of each of your turns.', 'not-your-turn');
      if (s.combat) s.combat.deathSaveDue = false;
      // Out of combat, each save stands for a turn: six seconds pass.
      else tx.advance(ROUND);
      if (isDead(s) || s.hp > 0 || s.death.stable) return;
      if (d === 20) {
        s.hp = 1;
        s.death = { s: 0, f: 0, stable: false, dead: false, wakesAt: null };
        s.conditions = s.conditions.filter(c => !(c.id === 'unconscious' && c.source === 'dying'));
        tx.log('death', 'Death save: natural 20! Back up with 1 HP.', 'good');
        tx.notice = 'Natural 20: you regain 1 HP and wake up (still prone).';
        return;
      }
      // A death save is a saving throw: flat save bonuses (Cloak of Protection) apply. PHB p. 197.
      // Effect dice (Bless) rolled with it arrive as `bonus`.
      const extra = typeof a.bonus === 'number' && Number.isFinite(a.bonus) ? Math.max(-20, Math.min(20, Math.floor(a.bonus))) : 0;
      const sb = saveBonus(def, s) + extra;
      const total = d + sb;
      const ok = d !== 1 && total >= 10;
      if (d === 1) s.death.f += 2;
      else if (!ok) s.death.f += 1;
      else s.death.s += 1;
      s.death.f = Math.min(3, s.death.f);
      s.death.s = Math.min(3, s.death.s);
      const shown = sb ? `${d} ${signed(sb)} = ${total}` : `${d}`;
      tx.log('death', `Death save ${shown}: ${d === 1 ? 'natural 1, two failures' : ok ? 'success' : 'failure'} (${s.death.s} ✓ / ${s.death.f} ✗).`, ok ? 'good' : 'bad');
      if (s.death.f >= 3) tx.die(`Three death save failures: ${tx.who} dies.`);
      else if (s.death.s >= 3) {
        tx.setStable();
        tx.log('death', `Three successes: ${tx.who} is stable and wakes with 1 HP in ${formatDuration(s.death.wakesAt! - s.clock.now)} unless healed sooner.`, 'good');
      }
      return;
    }
    case 'stabilized': {
      if (isDead(s) || s.hp > 0) tx.refuse('Only a creature at 0 HP that is still alive can be stabilised.');
      if (s.death.stable) tx.refuse(`${tx.who} is already stable.`);
      tx.setStable();
      tx.log('death', `Stabilised${a.source ? ` by ${clean(a.source, 60)}` : ''}: no more death saves; wakes with 1 HP in ${formatDuration(s.death.wakesAt! - s.clock.now)}.`, 'good');
      return;
    }
    case 'revive': {
      if (!isDead(s)) tx.refuse(`${tx.who} isn’t dead.`);
      const hp = tx.whole(a.hp ?? 1, 1, Math.max(1, hpMax(def, s)), 'HP');
      s.death = { s: 0, f: 0, stable: false, dead: false, wakesAt: null };
      if (s.exhaustion >= 6) s.exhaustion = 5;
      s.hp = hp;
      s.conditions = s.conditions.filter(c => !(c.id === 'unconscious' && c.source === 'dying'));
      tx.log('death', `Returned to life${a.source ? ` (${clean(a.source, 60)})` : ''} with ${hp} HP.`, 'good');
      return;
    }
    case 'concSave': {
      if (!s.conc || !s.concSaves.length) tx.refuse('No concentration save is pending.');
      const dc = s.concSaves.shift()!;
      if (a.success) tx.log('conc', `Kept concentration on ${s.conc.spell} (DC ${dc}).`, 'good');
      else tx.endConc(`failed the DC ${dc} CON save`);
      return;
    }
    case 'dropConcentration': if (!s.conc) tx.refuse('You aren’t concentrating on anything.'); tx.endConc('dropped'); return;
    case 'setExhaustion': {
      const level = Math.max(0, Math.min(6, Math.floor(a.level)));
      if (!Number.isFinite(a.level)) tx.refuse('Exhaustion is a level from 0 to 6.');
      const before = s.exhaustion;
      s.exhaustion = level;
      s.hp = Math.min(s.hp, hpMax(def, s));
      tx.log('condition', `Exhaustion ${before} → ${level}.`, level > before ? 'bad' : 'good');
      if (level >= 6) tx.die('Exhaustion level 6: death (2014 rules).');
      else tx.afterConditionChange();
      return;
    }
    case 'toggleCondition': {
      if (!CONDITIONS.some(c => c.id === a.condition)) tx.refuse('Unknown condition.', 'unknown');
      if (s.conditions.some(c => c.id === a.condition)) {
        if (a.condition === 'unconscious' && s.hp === 0 && !isDead(s)) tx.refuse('You’re unconscious because you’re at 0 HP. Heal first.');
        tx.removeCondition(a.condition);
        if (a.condition === 'invisible' && s.conc && findSpell(def, s.conc.spell)?.selfInvisible) s.conc.target = 'other';
        tx.log('condition', `${label(a.condition)} ended.`, 'good');
      } else {
        if (a.durationSec != null && !(Number.isFinite(a.durationSec) && a.durationSec > 0)) tx.refuse('A condition lasts a positive number of seconds, or until it’s removed.', 'invalid-input');
        const immune = [...(def.conditionImmunities ?? []), ...(def.immune ?? [])].includes(a.condition) ? def.race
          : s.effects.find(e => e.mods?.immune?.includes(a.condition))?.name;
        if (immune) tx.refuse(`${tx.who} can’t be ${label(a.condition).toLowerCase()} (${immune}).`);
        if (a.condition === 'unconscious' && a.magicalSleep && def.immuneToMagicalSleep) tx.refuse(`Magic can’t put ${tx.who} to sleep (Fey Ancestry).`);
        const more = conditionExtras(tx, a);
        let secs = a.durationSec ? Math.max(1, Math.min(CAPS.time, Math.round(a.durationSec))) : null;
        // Outside initiative a turn boundary is six seconds per turn away.
        if (more.until && !s.combat) { secs = Math.min(secs ?? Infinity, more.until.turns * ROUND); delete more.until; }
        tx.addCondition(a.condition, secs ? s.clock.now + secs : null, a.source ? clean(a.source, 60) : undefined, more);
        if (a.condition === 'unconscious') tx.fallUnconscious();
        tx.afterConditionChange();
        const ends = [secs ? `for ${formatDuration(secs)}` : '', more.until ? `until the ${more.until.boundary} of your ${more.until.turns > 1 ? `turn after next` : 'next turn'}` : '',
          more.save ? `${more.save.ability.toUpperCase()} save DC ${more.save.dc} at the ${more.save.when} of each of your turns` : ''].filter(Boolean);
        tx.log('condition', `${label(a.condition)}${ends.length ? ` (${ends.join('; ')})` : ''}.`, 'bad');
      }
      return;
    }
    case 'conditionSave': {
      const i = s.conditionSaves.findIndex(x => x.condition === a.condition);
      if (i < 0) tx.refuse(`No save against ${label(a.condition).toLowerCase()} is due.`);
      const due = s.conditionSaves[i];
      s.conditionSaves.splice(i, 1);
      if (a.success) { tx.removeCondition(a.condition); tx.afterConditionChange(); tx.log('condition', `${label(a.condition)} ended: ${due.ability.toUpperCase()} save DC ${due.dc} succeeded.`, 'good'); }
      else tx.log('condition', `Still ${label(a.condition).toLowerCase()}: the ${due.ability.toUpperCase()} save DC ${due.dc} failed.`, 'bad');
      return;
    }
    case 'setInspiration': s.inspiration = a.value; tx.log('note', a.value ? 'Gained Inspiration.' : 'Spent Inspiration: advantage on one roll.'); return;

    // ── Spells ──────────────────────────────────────────────────────
    case 'cast': return cast(tx, a);
    case 'releaseReadied': {
      const r = s.readied;
      if (!r) tx.refuse('Nothing is readied.');
      tx.requireAct('take a reaction');
      const weapon = r.weapon ? def.attacks.find(x => x.id === r.weapon) : undefined;
      if (weapon) weaponReady(tx, weapon);
      tx.spend('reaction', `Readied: ${r.response}`);
      s.readied = null;
      if (weapon?.ammo) { s.resources[weapon.ammo] -= 1; s.ammoFired[weapon.ammo] = (s.ammoFired[weapon.ammo] ?? 0) + 1; }
      if (weapon) tx.endConditionsOn('attack');
      if (r.spell && s.conc?.readied) {
        const sp = findSpell(def, r.spell)!;
        if (sp.conc) {
          s.conc = { spell: sp.name, slot: s.conc.slot, startedAt: s.clock.now, endsAt: sp.durationSec ? s.clock.now + sp.durationSec : null, target: s.conc.target, };
          if (sp.selfInvisible && s.conc.target === 'self') tx.addCondition('invisible', s.conc.endsAt, `spell:${sp.name}`);
        } else s.conc = null;
      }
      if (r.attack) { tx.endSelfInvisibility('you attacked'); s.hidden = false; }
      if (r.spell) tx.endConditionsOn('cast');
      const rsp = r.spell ? findSpell(def, r.spell) : undefined;
      if (rsp?.effect) tx.addEffect({ name: rsp.effect.name, tag: 'spell', endsAt: s.clock.now + rsp.effect.durationSec });
      tx.log('combat', `Reaction: ${r.response}.`);
      return;
    }
    case 'useResource': {
      const r = def.resources.find(x => x.id === a.resource);
      const u = r?.uses.find(x => x.id === a.use);
      if (!r || !u) tx.refuse('Unknown resource.', 'unknown');
      if (u.needsAct !== false) tx.requireAct(`use ${u.label}`);
      if ((s.resources[r.id] ?? 0) < 1) tx.refuse(`No ${r.short} left.${r.recharge === 'short' ? ' It comes back on a short or long rest.' : r.recharge === 'long' ? ' It comes back on a long rest.' : ''}`, 'no-resource');
      const named = clean(a.target, 60);
      // Bardic Inspiration goes to a creature other than you, and one can hold only one die (PHB p.53).
      if (u.otherOnly && named && [def.short, def.name, 'me', 'myself', 'self'].some(x => x.toLowerCase() === named.toLowerCase())) tx.refuse(`${u.label} goes to a creature other than you.`);
      if (u.onePerTarget && u.effect && named && s.effects.some(e => e.name.toLowerCase() === `${u.effect!.name}: ${named}`.toLowerCase())) tx.refuse(`${named} already holds ${u.effect.name}; a creature can hold only one at a time.`);
      if (u.grants === 'action' && s.combat && !s.combat.turn) tx.refuse(`${u.label} is used on your turn.`, 'not-your-turn');
      if (u.time === 'minute' && s.combat) tx.refuse(`${u.label} takes ${formatDuration(u.seconds ?? MINUTE)}; it doesn’t fit in a combat round.`);
      if (u.time === 'action' || u.time === 'bonus' || u.time === 'reaction') tx.spend(u.time, u.label);
      s.resources[r.id] -= 1;
      const target = clean(a.target, 60);
      if (!s.combat && u.seconds) tx.advance(u.seconds);
      if (u.effect) tx.addEffect({ name: u.effect.target && target ? `${u.effect.name}: ${target}` : u.effect.name, tag: r.id === 'inspiration' ? 'inspiration-given' : 'performance', endsAt: s.clock.now + u.effect.durationSec });
      if (def.mantle && r.id === def.mantle.resource && u.id === 'mantle' && a.includeSelf) tx.gainTemp(def.mantle.temp, 'Mantle of Inspiration');
      // Action Surge: one more action this turn, with a fresh Attack action.
      if (u.grants === 'action' && s.combat) {
        Object.assign(s.combat, { action: false, lastAction: null, attacks: 0, loadingShot: false, surged: true });
        tx.log('combat', 'You can take one more action this turn.');
      }
      tx.log('resource', `${u.label}${target ? ` → ${target}` : ''} (${r.short} ${s.resources[r.id] + 1} → ${s.resources[r.id]}).`);
      tx.notice = u.note;
      return;
    }
    case 'flashOfGenius': {
      const f = def.flashOfGenius;
      if (!f) tx.refuse(`${tx.who} doesn’t have Flash of Genius.`);
      tx.requireAct('use a reaction');
      if ((s.resources[f.resource] ?? 0) < 1) tx.refuse('No Flash of Genius uses left until a long rest.');
      tx.spend('reaction', 'Flash of Genius');
      s.resources[f.resource] -= 1;
      const target = clean(a.target, 80) || 'the check or save';
      tx.log('resource', `Flash of Genius: +${f.bonus} to ${target} (${s.resources[f.resource]} left).`);
      tx.notice = `Say: “Flash of Genius, +${f.bonus}.” Your own or a visible creature’s check or save within ${f.rangeFt} ft — not attack rolls.`;
      return;
    }
    case 'togglePrepared': {
      if (def.spellcasting.kind !== 'prepared') tx.refuse(`${tx.who} knows spells rather than preparing them.`);
      const sp = findSpell(def, a.spell);
      if (!sp || sp.level === 0 || sp.always) tx.refuse('That spell can’t be prepared or unprepared.');
      if (!a.force) {
        if (s.combat) tx.refuse('Change prepared spells after a long rest, not during combat.');
        if (!prepareWindowOpen(s)) tx.refuse('You change prepared spells when you finish a long rest. Use Edit mode to correct the list.', 'prepare-window');
      }
      if (s.prepared.includes(sp.name)) s.prepared = s.prepared.filter(x => x !== sp.name);
      else {
        if (s.prepared.length >= preparedLimit(def)) tx.refuse(`You can prepare ${preparedLimit(def)} spells. Unprepare one first.`);
        s.prepared = [...s.prepared, sp.name];
      }
      tx.log('cast', `${s.prepared.includes(sp.name) ? 'Prepared' : 'Unprepared'} ${sp.name}.`);
      return;
    }

    case 'setPrepared': {
      if (def.spellcasting.kind !== 'prepared') tx.refuse(`${tx.who} knows spells rather than preparing them.`);
      const allowed = def.spells.filter(x => x.level > 0 && !x.always);
      const list = [...new Set(a.spells)].map(name => allowed.find(x => x.name === name));
      if (list.some(x => !x)) tx.refuse('Only leveled spells that aren’t always prepared can be on the list.');
      if (list.length > preparedLimit(def)) tx.refuse(`You can prepare ${preparedLimit(def)} spells.`);
      if (!a.force) {
        if (s.combat) tx.refuse('Change prepared spells after a long rest, not during combat.');
        if (!prepareWindowOpen(s)) tx.refuse('You change prepared spells when you finish a long rest. Use Edit mode to correct the list.', 'prepare-window');
      }
      s.prepared = list.map(x => x!.name);
      // Preparing takes at least 1 minute per spell level for each spell on the list (TCoE).
      const minutes = list.reduce((m, x) => m + x!.level, 0);
      if (!a.force && minutes) tx.advance(minutes * MINUTE, 'preparing spells');
      tx.log('cast', `Prepared ${s.prepared.length} spells: ${s.prepared.join(', ')}.`);
      return;
    }

    // ── Combat ──────────────────────────────────────────────────────
    case 'startCombat': {
      if (s.combat) tx.refuse('Combat is already running.');
      if (s.rest) closeRest(tx, 'combat started', a.songFace);
      // A spell held with Ready lasts only until your next turn; it doesn't carry into a new fight.
      if (s.conc?.readied) tx.endConc('combat started');
      s.combat = freshCombat(s.clock.now, !!a.surprised);
      s.readied = null;
      tx.log('combat', `Combat started${a.surprised ? ' — surprised' : ''}.`);
      const init = rollAdvice(s, 'initiative', 'dex');
      const how = init.mode === 'disadvantage' ? ` with disadvantage (${init.disadvantage.join(', ')})` : init.mode === 'advantage' ? ` with advantage (${init.advantage.join(', ')})` : '';
      tx.notice = `Roll initiative: d20${signed(n.initiative)}${how}.${a.surprised ? ' Surprised: no movement or actions on your first turn, no reactions until it ends.' : ''}`;
      return;
    }
    case 'setInitiative': {
      if (!s.combat) tx.refuse('Start combat first.');
      if (typeof a.value !== 'number' || !Number.isFinite(a.value) || Math.abs(a.value) > 100) tx.refuse('Enter the initiative total.', 'invalid-input');
      s.combat.initiative = Math.floor(a.value);
      tx.log('combat', `Initiative ${s.combat.initiative}.`);
      return;
    }
    case 'startTurn': {
      const c = s.combat;
      if (!c) tx.refuse('Start combat first.');
      if (c.turn) tx.refuse('Your turn is already running.');
      if (c.round >= 1) tx.advance(ROUND);
      const cc = s.combat;
      if (!cc) return;
      cc.round += 1;
      Object.assign(cc, { turn: true, action: false, bonus: false, object: false, draw: false, stow: false, move: 0, dash: false, disengage: false, spells: [], lastAction: null, lastBonus: null, companionMoved: false });
      if (!cc.surprised) { cc.reaction = false; cc.lastReaction = null; }
      if (cc.surprised) { cc.action = true; cc.bonus = true; }
      tx.dropEffects(e => e.until === 'start-of-turn', 'start of your turn');
      turnBoundary(tx, 'start');
      if (s.readied) {
        if (s.conc?.readied) tx.endConc('the readied spell wasn’t released before your turn');
        s.readied = null;
        tx.log('combat', 'Your readied action lapsed.');
      }
      cc.deathSaveDue = isDying(s);
      tx.log('turn', `Round ${cc.round}: your turn.`);
      const hero = s.conc && s.conc.target === 'self' ? findSpell(def, s.conc.spell) : undefined;
      if (hero?.selfTempEachTurn && canAct(s)) tx.gainTemp(hero.selfTempEachTurn, hero.name);
      if (cc.deathSaveDue) tx.notice = 'You’re dying: roll a death save (plain d20) before anything else.';
      else if (s.conditionSaves.length) tx.notice = saveNotice(s);
      return;
    }
    case 'endTurn': {
      const c = s.combat;
      if (!c?.turn) tx.refuse('It isn’t your turn.');
      c.turn = false;
      c.dash = false;
      c.disengage = false;
      tx.dropEffects(e => e.until === 'end-of-turn', 'end of your turn');
      // Your turn's movement and attack economy close with it.
      c.attacks = 0; c.loadingShot = false; c.lightAttack = false; c.surged = false;
      turnBoundary(tx, 'end');
      if (s.conditionSaves.length) tx.notice = saveNotice(s);
      if (c.surprised) { c.surprised = false; c.reaction = false; c.lastReaction = null; tx.log('combat', 'No longer surprised: your reaction is available.'); }
      tx.log('turn', `Ended your turn (round ${c.round}).`);
      return;
    }
    case 'endCombat': {
      const c = s.combat;
      if (!c) tx.refuse('No combat is running.');
      const rounds = c.round;
      if (rounds >= 1) tx.advance(ROUND);
      s.combat = null;
      s.hidden = false;
      s.grappling = null;
      s.readied = null;
      if (s.conc?.readied) tx.endConc('combat ended', true);
      // Turn-bound conditions outlast the fight by six seconds a turn.
      for (const x of s.conditions) if (x.until) { x.endsAt = Math.min(x.endsAt ?? Infinity, s.clock.now + x.until.turns * ROUND); delete x.until; }
      const elapsed = rounds * ROUND;
      const duration = elapsed < MINUTE ? `${elapsed} s` : formatDuration(elapsed);
      tx.log('combat', `Combat ended after ${rounds} round${rounds === 1 ? '' : 's'} (${duration}).`, undefined, { fight: { rounds } });
      const fired = def.resources.filter(r => r.ammo && (s.ammoFired[r.id] ?? 0) > 0);
      if (fired.length) tx.notice = `Spend a minute searching to recover half of what you fired: ${fired.map(r => `${s.ammoFired[r.id]} ${r.short}`).join(', ')}.`;
      return;
    }
    case 'move': {
      const c = s.combat;
      if (!c) tx.refuse('Movement is tracked during combat.');
      if (!c.turn) tx.refuse('You move on your own turn (or with a reaction your DM allows).');
      const feet = Math.round(a.feet * 4) / 4;
      if (!Number.isFinite(feet) || feet <= 0) tx.refuse('Enter a distance in feet.');
      let terrain: Terrain = a.terrain ?? 'normal';
      // Prone: the only way to move is to crawl, unless you stand up first (PHB p. 191, 292).
      if (s.conditions.some(x => x.id === 'prone')) {
        if (terrain === 'normal' || terrain === 'crawl') terrain = 'crawl';
        else if (terrain === 'difficult' || terrain === 'crawl-difficult') terrain = 'crawl-difficult';
        else tx.refuse('While prone you can only crawl. Stand up first.');
      }
      const cost = feet * MULT[terrain];
      const left = moveRemaining(def, s);
      if (speed(def, s) === 0) tx.refuse('Your speed is 0 right now.');
      if (cost > left) tx.refuse(`That costs ${cost} ft but you have ${left} ft left.`);
      c.move += cost;
      tx.log('combat', `${terrain.startsWith('crawl') ? 'Crawled' : 'Moved'} ${feet} ft${terrain !== 'normal' ? ` (${terrain}, costs ${cost} ft)` : ''}; ${moveRemaining(def, s)} ft left.`);
      return;
    }
    case 'standUp': {
      if (!s.conditions.some(c => c.id === 'prone')) tx.refuse('You aren’t prone.');
      if (s.hp === 0) tx.refuse('You can’t stand while unconscious.', 'incapacitated');
      if (speed(def, s) === 0) tx.refuse('Your speed is 0, so you can’t stand up right now.');
      if (s.combat) {
        const cost = Math.floor(speed(def, s) / 2);
        if (!s.combat.turn) tx.refuse('Stand up on your turn.');
        if (cost === 0 || moveRemaining(def, s) < cost) tx.refuse(`Standing costs half your speed (${cost || 'some'} ft), which you don’t have left.`);
        s.combat.move += cost;
        tx.log('combat', `Stood up (${cost} ft of movement).`);
      } else tx.log('condition', 'Stood up.');
      tx.removeCondition('prone');
      return;
    }
    case 'dropProne': {
      if (s.conditions.some(c => c.id === 'prone')) tx.refuse('Already prone.');
      tx.addCondition('prone');
      tx.log('condition', 'Dropped prone (no movement needed).');
      return;
    }
    case 'combatAction': return combatAction(tx, a);
    case 'attack': return attack(tx, a);
    case 'ready': {
      tx.requireAct('ready an action');
      const trigger = clean(a.trigger, 160), response = clean(a.response, 160);
      if (!trigger || !response) tx.refuse('Ready needs a trigger you can perceive and the response you’ll take.', 'invalid-input');
      const weapon = a.weapon ? def.attacks.find(x => x.id === a.weapon) : undefined;
      if (a.weapon && !weapon) tx.refuse('Unknown attack.', 'unknown');
      if (weapon) weaponReady(tx, weapon);
      tx.spend('action', `Ready: ${response}`);
      if (s.conc?.readied) tx.endConc('replaced the readied spell');
      s.readied = { trigger, response, attack: !!a.attack || !!weapon, ...(weapon ? { weapon: weapon.id } : {}), spell: null, at: s.clock.now };
      tx.log('combat', `Readied: ${response} when ${trigger}.`);
      tx.notice = s.combat ? 'When the trigger happens before your next turn, release it with your reaction.' : 'Outside initiative this is an intent the DM adjudicates.';
      return;
    }
    case 'useTurn': {
      if (!s.combat) tx.refuse('Action economy is tracked during combat.');
      tx.requireAct();
      tx.spend(a.kind, clean(a.label, 120) || 'Other');
      tx.log('combat', `${a.kind === 'bonus' ? 'Bonus action' : a.kind[0].toUpperCase() + a.kind.slice(1)}: ${clean(a.label, 120) || 'other'}.`);
      return;
    }
    case 'objectInteraction': {
      tx.requireAct();
      const text = clean(a.text, 160);
      if (!text) tx.refuse('Describe the interaction.');
      if (s.combat) {
        if (!s.combat.turn) tx.refuse('Free object interactions happen on your turn.');
        if (s.combat.object) tx.refuse('Your free object interaction is used; another needs the Use an Object action.');
        s.combat.object = true;
      }
      tx.log('item', `Object interaction: ${text}.`);
      return;
    }
    case 'releaseGrapple': if (!s.grappling) tx.refuse('You aren’t grappling anyone.'); tx.log('combat', `Released ${s.grappling.target}.`); s.grappling = null; return;
    case 'setDragging': if (!s.grappling) tx.refuse('You aren’t grappling anyone.'); s.grappling.dragging = a.dragging; tx.log('combat', a.dragging ? `Dragging ${s.grappling.target}: speed halved.` : 'Stopped dragging.'); return;
    case 'setHidden': s.hidden = a.hidden; tx.log('combat', a.hidden ? 'Hidden.' : 'No longer hidden.'); return;
    case 'setCover': {
      if (a.cover !== null && a.cover !== 'half' && a.cover !== 'three-quarters') tx.refuse('Cover is half, three-quarters, or none.', 'invalid-input');
      if (!s.combat && a.cover) tx.refuse('Cover is tracked during combat.', 'not-in-combat');
      s.cover = a.cover;
      tx.log('combat', a.cover === 'half' ? 'Behind half cover: +2 AC and DEX saves.' : a.cover ? 'Behind three-quarters cover: +5 AC and DEX saves.' : 'No cover.');
      return;
    }
    case 'setEngaged': {
      if (!s.combat) tx.refuse('This is tracked during combat.', 'not-in-combat');
      s.combat.engaged = a.engaged;
      tx.log('combat', a.engaged ? 'A hostile creature is within 5 ft: your ranged attacks have disadvantage.' : 'No hostile creature within 5 ft.');
      return;
    }

    // ── Hands and inventory ─────────────────────────────────────────
    case 'equip': case 'stow': case 'drop': case 'pickUp': return hands(tx, a);
    case 'addItem': {
      const name = clean(a.name, 100);
      if (!name) tx.refuse('Give the item a name.');
      const quantity = a.quantity === undefined ? 1 : tx.whole(a.quantity, 0, 9999, 'Quantity');
      if (s.inventory.length >= MAX_ITEMS) tx.refuse(`The satchel holds at most ${MAX_ITEMS} entries. Remove or merge some first.`, 'invalid-input');
      const notes = clean(a.notes, 500);
      // Tag it now, so rules never have to read the name again.
      const tags = a.tags ? validTags(a.tags) : guessTags({ id: '', name, quantity, notes });
      s.inventory.push({ id: tx.id('item'), name, quantity, notes, tags });
      tx.log('item', `Added ${quantity}× ${name}.`);
      return;
    }
    case 'updateItem': {
      const item = s.inventory.find(i => i.id === a.id);
      if (!item) tx.refuse('That item isn’t in the satchel.');
      if (a.name !== undefined) { const name = clean(a.name, 100); if (!name) tx.refuse('An item needs a name.'); item.name = name; }
      if (a.quantity !== undefined) item.quantity = tx.whole(a.quantity, 0, 9999, 'Quantity');
      if (a.notes !== undefined) item.notes = clean(a.notes, 500);
      if (a.tags !== undefined) item.tags = validTags(a.tags);
      if (item.quantity === 0) for (const side of ['left', 'right'] as const) if (s.hands[side] === `inventory:${item.id}` || def.handItems.some(h => h.id === s.hands[side] && h.inventoryId === item.id)) s.hands[side] = null;
      tx.log('item', `Updated ${item.name} (×${item.quantity}).`);
      return;
    }
    case 'removeItem': {
      const item = s.inventory.find(i => i.id === a.id);
      if (!item) tx.refuse('That item isn’t in the satchel.');
      s.inventory = s.inventory.filter(i => i.id !== a.id);
      const ids = new Set([`inventory:${item.id}`, ...def.handItems.filter(h => h.inventoryId === item.id).map(h => h.id)]);
      for (const side of ['left', 'right'] as const) if (s.hands[side] && ids.has(s.hands[side]!)) s.hands[side] = null;
      tx.log('item', `Removed ${item.name}.`);
      return;
    }

    // ── Eldritch Cannon ─────────────────────────────────────────────
    case 'buildCannon': {
      const c = def.cannon;
      if (!c) tx.refuse(`${tx.who} can’t build an Eldritch Cannon.`);
      tx.requireAct('build');
      if (s.cannon) tx.refuse(`Only one cannon at a time. Dismiss ${c.name} first (an action).`);
      if (!cannonToolsReady(def, s)) tx.refuse('Building needs smith’s or woodcarver’s tools in hand. Draw them first.');
      if (a.slot !== undefined && (!Number.isInteger(a.slot) || a.slot < 1 || a.slot > s.slots.length)) tx.refuse('Pick a spell slot level you have.', 'invalid-input');
      if (a.slot !== undefined && s.slots[a.slot - 1] < 1) tx.refuse(`No ${ordinal(a.slot)}-level slots left.`, 'no-slot');
      // The free build goes first unless you name a slot to spend.
      const free = a.slot === undefined && (s.resources[c.freeResource] ?? 0) > 0;
      const slot = free ? null : a.slot ?? lowestSlot(s, 1);
      if (!free && slot === null) tx.refuse('The free build is used and no spell slots are left.', 'no-slot');
      tx.spend('action', `Build ${c.name}`);
      if (free) s.resources[c.freeResource] -= 1; else s.slots[slot! - 1] -= 1;
      const form = c.forms.find(f => f.id === a.form)!;
      s.cannon = { form: a.form, size: a.size ?? 'small', legs: a.legs ?? true, hp: cannonMax(def), temp: 0, createdAt: s.clock.now, endsAt: s.clock.now + c.durationSec, inRange: true };
      tx.log('cannon', `Built ${a.size === 'tiny' ? 'tiny' : 'small'} ${c.name} as ${form.name} (${cannonMax(def)} HP, until ${formatClock(s.cannon.endsAt)})${free ? ' with the free build' : ` with a ${ordinal(slot!)}-level slot`}.`, 'good');
      return;
    }
    case 'activateCannon': {
      const c = def.cannon;
      if (!c || !s.cannon) tx.refuse('No cannon on the field.');
      tx.requireAct('command the cannon');
      if (!s.cannon.inRange) tx.refuse(`You must be within ${c.rangeFt} ft of ${c.name} to activate it.`);
      if (a.move && !s.cannon.legs) tx.refuse(`${c.name} was built without legs, so it can’t move.`);
      tx.spend('bonus', `Activate ${c.name}`);
      if (s.combat) s.combat.companionMoved = !!a.move;
      const form = c.forms.find(f => f.id === s.cannon!.form)!;
      tx.log('cannon', `${c.name}: ${form.name}${a.move ? `, moved up to ${c.moveFt} ft` : ''}.`);
      if (a.protect && s.cannon.form !== 'protector') tx.refuse('Only the Protector grants temporary hit points.');
      if (a.protect) {
        const amt = tx.amount(a.protect.amount, 'Temporary HP');
        s.cannon.temp = Math.max(s.cannon.temp, amt);
        if (a.protect.self) tx.gainTemp(amt, 'Protector');
      }
      return;
    }
    case 'damageCannon': {
      const c = def.cannon;
      if (!c || !s.cannon) tx.refuse('No cannon on the field.');
      // The cannon is an object: immune to poison and psychic damage (TCoE p. 18).
      if (a.damageType && /^(poison|psychic)$/i.test(a.damageType.trim())) { tx.log('cannon', `${c.name} is immune to ${a.damageType.trim().toLowerCase()} damage.`); return; }
      const amount = tx.amount(a.amount, 'Damage');
      const absorbed = Math.min(s.cannon.temp, amount);
      s.cannon.temp -= absorbed;
      s.cannon.hp -= amount - absorbed;
      if (s.cannon.hp <= 0) { tx.clearCannon(); tx.log('cannon', `${c.name} took ${amount} damage and was destroyed.`, 'bad'); }
      else tx.log('cannon', `${c.name} took ${amount} damage${absorbed ? ` (${absorbed} to temporary HP)` : ''}: ${s.cannon.hp}/${cannonMax(def)} HP.`, 'bad');
      return;
    }
    case 'healCannon': {
      const c = def.cannon;
      if (!c || !s.cannon) tx.refuse('No cannon on the field.');
      const amount = tx.amount(a.amount, 'Repair');
      const before = s.cannon.hp;
      s.cannon.hp = Math.min(cannonMax(def), s.cannon.hp + amount);
      tx.log('cannon', `${c.name} repaired: ${before} → ${s.cannon.hp} HP.`, 'good');
      return;
    }
    case 'dismissCannon': {
      const c = def.cannon;
      if (!c || !s.cannon) tx.refuse('No cannon on the field.');
      tx.requireAct('dismiss the cannon');
      tx.spend('action', `Dismiss ${c.name}`);
      tx.clearCannon();
      tx.log('cannon', `Dismissed ${c.name}. The build isn’t refunded.`);
      return;
    }
    case 'cannonRange': if (!s.cannon) tx.refuse('No cannon on the field.'); s.cannon.inRange = a.inRange; tx.log('cannon', a.inRange ? `Within ${def.cannon!.rangeFt} ft of ${def.cannon!.name}.` : `More than ${def.cannon!.rangeFt} ft from ${def.cannon!.name}.`); return;

    // ── Magical Tinkering ───────────────────────────────────────────
    case 'tinker': {
      const t = def.magicalTinkering;
      if (!t) tx.refuse(`${tx.who} doesn’t have Magical Tinkering.`);
      tx.requireAct();
      if (!toolsReady(def, s)) tx.refuse('Magical Tinkering needs thieves’ tools or artisan’s tools in hand.');
      const text = clean(a.text, 180);
      if (!text) tx.refuse('Describe the Tiny object and its property.');
      tx.spend('action', `Magical Tinkering: ${text}`);
      s.tinkered.push({ id: tx.id('tinker'), text, at: s.clock.now });
      if (s.tinkered.length > t.max) { const gone = s.tinkered.shift()!; tx.log('effect', `Oldest tinkering ended: ${gone.text}.`); }
      tx.log('effect', `Magical Tinkering: ${text} (${s.tinkered.length}/${t.max}).`);
      return;
    }
    case 'untinker': {
      const item = s.tinkered.find(t => t.id === a.id);
      if (!item) tx.refuse('That tinkering is already gone.');
      tx.requireAct();
      tx.spend('action', 'End Magical Tinkering');
      s.tinkered = s.tinkered.filter(t => t.id !== a.id);
      tx.log('effect', `Ended tinkering: ${item.text}.`);
      return;
    }

    // ── Time and rest ───────────────────────────────────────────────
    case 'advance': {
      if (s.combat) tx.refuse('In combat, time moves round by round. End combat to skip ahead.');
      const secs = Math.round(a.seconds);
      if (!Number.isFinite(secs) || secs < 1 || secs > 30 * DAY) tx.refuse('Advance by between 1 second and 30 days.', 'invalid-input');
      if (s.clock.now + secs > CAPS.time) tx.refuse('That’s past the end of the calendar.', 'invalid-input');
      // Moving on closes the window for spending Hit Dice.
      if (s.rest) closeRest(tx, 'time moved on', a.songFace);
      tx.advance(secs, clean(a.reason, 80) || 'time skip');
      return;
    }
    case 'addEffect': {
      const name = clean(a.name, 120);
      if (!name) tx.refuse('Name the effect.', 'invalid-input');
      const secs = a.seconds === null ? null : Math.round(a.seconds);
      if (secs !== null && !(secs > 0 && secs <= 365 * DAY)) tx.refuse('Give the effect a positive duration.', 'invalid-input');
      if (s.effects.length >= CAPS.effects) tx.refuse(`At most ${CAPS.effects} effects at once. End some first.`, 'invalid-input');
      if (a.until && a.until !== 'start-of-turn' && a.until !== 'end-of-turn') tx.refuse('An effect ends at the start or end of your turn.', 'invalid-input');
      const mods = a.mods ? validMods(a.mods) : undefined;
      tx.addEffect({ name, tag: 'custom', endsAt: secs === null ? null : s.clock.now + secs, ...(a.note ? { note: clean(a.note, 300) } : {}), ...(mods ? { mods } : {}), ...(a.until ? { until: a.until } : {}) });
      tx.afterConditionChange();
      tx.log('effect', `Tracking ${name}${secs ? ` for ${formatDuration(secs)}` : ''}.`);
      return;
    }
    case 'removeEffect': {
      const e = s.effects.find(x => x.id === a.id);
      if (!e) tx.refuse('That effect already ended.');
      tx.dropEffects(x => x.id === a.id, 'removed');
      return;
    }
    case 'shortRest': {
      if (s.combat) tx.refuse('You can’t rest during combat.');
      if (isDead(s)) tx.refuse(`${tx.who} is dead.`);
      if (isDying(s)) tx.refuse('A dying character can’t rest. Stabilise first.');
      if (s.rest) tx.refuse('A short rest is already open.');
      const start = s.clock.now;
      tx.advance(HOUR, 'short rest');
      const back = def.resources.filter(r => r.recharge === 'short' && s.resources[r.id] < r.max);
      for (const r of back) s.resources[r.id] = r.max;
      if (a.song && !DIE.test(a.song)) tx.refuse('Song of Rest is a d6, d8, d10 or d12.', 'invalid-input');
      const song = a.song || null;
      s.rest = { kind: 'short', startedAt: start, song, songUsed: false, spent: 0, healed: 0 };
      tx.log('rest', `Short rest finished${back.length ? `: ${back.map(r => r.short).join(', ')} recovered` : ''}. Spend Hit Dice now.`, 'good');
      return;
    }
    case 'spendHitDie': {
      const r = s.rest;
      if (!r) tx.refuse('Hit Dice are spent at the end of a short rest. Take a short rest first.');
      if (isDead(s)) tx.refuse(`${tx.who} is dead.`);
      if (s.hitDice < 1) tx.refuse('No Hit Dice left. They come back on a long rest.');
      let face: number;
      if (a.face !== undefined) {
        face = a.face;
        if (!Number.isInteger(face) || face < 1 || face > def.hitDie) tx.refuse(`Enter the d${def.hitDie} you rolled (1–${def.hitDie}).`);
        tx.rolls.push({ label: 'Hit die (physical)', physical: true, detail: `d${def.hitDie}[${face}] ${signed(n.mods.con)}`, total: face + n.mods.con });
      } else {
        const rr = roll(`1d${def.hitDie}`, { rng: tx.rng })!;
        face = rr.total;
        tx.rolls.push({ label: 'Hit die', detail: `${rr.detail} ${signed(n.mods.con)}`, total: face + n.mods.con });
      }
      const gain = Math.max(0, face + n.mods.con);
      s.hitDice -= 1;
      r.spent += 1;
      const before = s.hp;
      if (gain > 0) tx.heal(gain, 'hit die');
      r.healed += s.hp - before;
      tx.log('rest', `Spent a Hit Die: d${def.hitDie} ${face} ${signed(n.mods.con)} = ${gain}. Recovered ${s.hp - before} HP (${s.hitDice} left).`);
      return;
    }
    case 'finishRest': {
      if (!s.rest) tx.refuse('No rest is open.');
      closeRest(tx, undefined, a.songFace);
      return;
    }
    case 'longRest': {
      if (s.combat) tx.refuse('You can’t rest during combat.');
      if (isDead(s)) tx.refuse(`${tx.who} is dead.`);
      if (s.hp < 1) tx.refuse('You need at least 1 HP at the start of a long rest to gain its benefits.', 'long-rest-no-hp');
      const wait = longRestIn(s);
      if (!a.force && wait > 0) {
        tx.refuse(`Only one long rest per 24 hours: the last one started ${formatDuration(DAY - wait)} ago. The next can start in ${formatDuration(wait)}.`, 'long-rest-too-soon');
      }
      const start = s.clock.now;
      s.rest = null;
      if (s.conc) tx.endConc('you fell asleep');
      tx.advance(8 * HOUR, 'long rest');
      const exBefore = s.exhaustion;
      // Exhaustion drops by one only with food and drink (PHB p. 291).
      if (a.fed !== false) s.exhaustion = Math.max(0, s.exhaustion - 1);
      // Life drain and the like last until a long rest.
      s.hpMaxReduction = 0;
      s.hp = hpMax(def, s);
      s.temp = 0;
      s.tempSource = null;
      s.slots = [...def.spellcasting.slots];
      for (const r of def.resources) if (r.recharge !== 'never') s.resources[r.id] = r.max;
      const hdBefore = s.hitDice;
      s.hitDice = Math.min(def.level, s.hitDice + Math.max(1, Math.floor(def.level / 2)));
      s.death = { s: 0, f: 0, stable: false, dead: false, wakesAt: null };
      s.concSaves = [];
      s.readied = null;
      s.hidden = false;
      s.grappling = null;
      s.clock.lastLongRest = start;
      s.clock.lastLongRestEnd = s.clock.now;
      tx.log('rest', `Long rest: full HP, spell slots and features back, ${s.hitDice - hdBefore} Hit ${s.hitDice - hdBefore === 1 ? 'Die' : 'Dice'} recovered${exBefore > s.exhaustion ? `, exhaustion ${exBefore} → ${s.exhaustion}` : ''}.`, 'good');
      if (def.spellcasting.kind === 'prepared') tx.notice = 'You can change your prepared spells now (within the hour).';
      return;
    }
    case 'recoverAmmo': {
      const r = def.resources.find(x => x.id === a.resource && x.ammo);
      if (!r) tx.refuse('That isn’t ammunition.');
      if (s.combat) tx.refuse('Recover ammunition after the fight.');
      const fired = s.ammoFired[r.id] ?? 0;
      if (fired < 1) tx.refuse(`No ${r.short} fired since the last recovery.`);
      const back = Math.floor(fired / 2);
      tx.advance(MINUTE, `searching for ${r.short}`);
      s.resources[r.id] = Math.min(r.max, s.resources[r.id] + back);
      s.ammoFired[r.id] = 0;
      tx.log('resource', `Recovered ${back} of ${fired} ${r.short} fired.`);
      return;
    }

    // ── Misc ────────────────────────────────────────────────────────
    case 'setSanity': {
      if (!def.houseRules.sanity || n.sanityMax === null) tx.refuse('This character doesn’t track sanity.');
      const before = s.sanity ?? n.sanityMax;
      s.sanity = tx.whole(a.value, 0, n.sanityMax, 'Sanity');
      tx.log('note', `Sanity ${before} → ${s.sanity}.`, s.sanity < before ? 'bad' : 'good');
      if (s.sanity === 0 && before > 0) tx.notice = `${tx.who}’s sanity is 0. Tell your DM now.`;
      return;
    }
    case 'setNotes': s.notes = (a.text ?? '').slice(0, 20000); return;

    // ── Edit mode ───────────────────────────────────────────────────
    case 'edit': return edit(tx, a);
    case 'editSlots': {
      const max = Number.isInteger(a.level) ? def.spellcasting.slots[a.level - 1] : undefined;
      if (max === undefined) tx.refuse('No slots of that level.', 'invalid-input');
      s.slots[a.level - 1] = tx.whole(a.value, 0, max, 'Slots');
      tx.log('edit', `${ordinal(a.level)}-level slots set to ${s.slots[a.level - 1]}/${max}.`);
      return;
    }
    case 'editResource': {
      const r = def.resources.find(x => x.id === a.resource);
      if (!r) tx.refuse('Unknown resource.', 'unknown');
      s.resources[r.id] = tx.whole(a.value, 0, r.max, r.short);
      tx.log('edit', `${r.short} set to ${s.resources[r.id]}/${r.max}.`);
      return;
    }
    case 'editDeath': {
      if (s.hp > 0 || isDead(s)) tx.refuse(isDead(s) ? `${tx.who} is dead. Use Return to life to undo that.` : 'Death saves only apply at 0 HP.');
      s.death.s = tx.whole(a.s, 0, 2, 'Successes');
      s.death.f = tx.whole(a.f, 0, 2, 'Failures');
      tx.log('edit', `Death saves set to ${s.death.s} ✓ / ${s.death.f} ✗.`);
      return;
    }
    case 'editTurn': {
      if (!s.combat) tx.refuse('No combat is running.');
      s.combat[a.field] = a.used;
      if (!a.used) {
        if (a.field === 'action') s.combat.lastAction = null;
        if (a.field === 'bonus') s.combat.lastBonus = null;
        if (a.field === 'reaction') s.combat.lastReaction = null;
      }
      if (a.field === 'reaction' && !a.used) tx.dropEffects(e => e.tag === 'shield', 'corrected');
      tx.log('edit', `${a.field} marked ${a.used ? 'used' : 'available'}.`);
      return;
    }
    case 'editMove': {
      if (!s.combat) tx.refuse('No combat is running.');
      s.combat.move = Math.round(tx.whole(a.spent * 4, 0, 4000, 'Movement')) / 4;
      tx.log('edit', `Movement used set to ${s.combat.move} ft.`);
      return;
    }
    case 'editCannon': {
      if (!s.cannon) tx.refuse('No cannon on the field.');
      if (a.hp !== undefined) { const hp = tx.whole(a.hp, 0, cannonMax(def), 'HP'); if (hp === 0) { tx.clearCannon(); tx.log('edit', `${def.cannon!.name} marked destroyed.`); return; } s.cannon.hp = hp; }
      if (a.temp !== undefined) s.cannon.temp = tx.whole(a.temp, 0, CAPS.temp, 'Temporary HP');
      if (a.remainingSec !== undefined) s.cannon.endsAt = s.clock.now + tx.whole(a.remainingSec, 1, def.cannon!.durationSec, 'Time left');
      tx.log('edit', `${def.cannon!.name} corrected: ${s.cannon.hp} HP, ${s.cannon.temp} temp, ${formatDuration(s.cannon.endsAt - s.clock.now)} left.`);
      return;
    }
    case 'editClock': {
      const t = Math.floor(a.now);
      if (!Number.isFinite(t) || t < 0 || t > CAPS.time) tx.refuse('Invalid time.', 'invalid-input');
      if (t > s.clock.now) tx.advance(t - s.clock.now, 'clock set forward');
      else { s.clock.now = t; tx.log('edit', `Clock set to ${formatClock(t)}.`); }
      return;
    }
    case 'editEffect': {
      const e = s.effects.find(x => x.id === a.id);
      if (!e) tx.refuse('That effect already ended.');
      e.endsAt = a.remainingSec === null ? null : s.clock.now + tx.whole(a.remainingSec, 1, 365 * DAY, 'Time left');
      tx.log('edit', `${e.name}: ${a.remainingSec === null ? 'no end time' : `${formatDuration(a.remainingSec)} left`}.`);
      return;
    }
  }
}

function edit(tx: Tx, a: Extract<Action, { type: 'edit' }>): void {
  const { def, s } = tx;
  const v = Math.floor(a.value);
  if (typeof a.value !== 'number' || !Number.isFinite(v)) tx.refuse('Enter a number.', 'invalid-input');
  switch (a.field) {
    case 'hp': {
      if (isDead(s)) tx.refuse(`${tx.who} is dead. Use Return to life first.`, 'dead');
      const before = s.hp;
      s.hp = Math.max(0, Math.min(hpMax(def, s), v));
      if (s.hp === 0 && before > 0 && !isDead(s)) { if (s.conc) tx.endConc('dropped to 0 HP'); tx.fallUnconscious(); tx.afterConditionChange(); }
      if (s.hp > 0 && before === 0) { s.death = { s: 0, f: 0, stable: false, dead: false, wakesAt: null }; s.conditions = s.conditions.filter(c => !(c.id === 'unconscious' && c.source === 'dying')); }
      tx.log('edit', `HP set to ${s.hp}/${hpMax(def, s)}.`);
      return;
    }
    case 'temp': s.temp = Math.max(0, Math.min(CAPS.temp, v)); if (!s.temp) s.tempSource = null; tx.log('edit', `Temporary HP set to ${s.temp}.`); return;
    case 'hitDice': s.hitDice = Math.max(0, Math.min(def.level, v)); tx.log('edit', `Hit Dice set to ${s.hitDice}/${def.level}.`); return;
    case 'exhaustion': s.exhaustion = Math.max(0, Math.min(5, v)); s.hp = Math.min(s.hp, hpMax(def, s)); tx.log('edit', `Exhaustion set to ${s.exhaustion}.`); return;
    case 'sanity': {
      const max = nums(def).sanityMax;
      if (max === null) tx.refuse('This character doesn’t track sanity.');
      s.sanity = Math.max(0, Math.min(max, v));
      tx.log('edit', `Sanity set to ${s.sanity}/${max}.`);
      return;
    }
  }
}

function cast(tx: Tx, a: Extract<Action, { type: 'cast' }>): void {
  const { def, s } = tx;
  const sp: SpellDef | undefined = findSpell(def, a.spell);
  if (def.spellcasting.kind === 'none') tx.refuse(`${tx.who} doesn’t cast spells.`);
  if (!sp) tx.refuse('Unknown spell.', 'unknown');
  tx.requireAct('cast spells');
  const ritual = !!a.ritual;
  if (!isCastable(def, s, sp, ritual)) tx.refuse(`${sp.name} isn’t prepared. Prepare it after a long rest.`);
  // You can't speak (Silence, a gag): no verbal components.
  const mute = s.effects.find(e => e.mods?.silenced);
  if (mute && /(^|,\s*)V\b/.test(sp.components)) tx.refuse(`${sp.name} has a verbal component and you can’t speak (${mute.name}).`);
  if (ritual) {
    if (!sp.ritual || !def.spellcasting.ritual) tx.refuse(`${sp.name} can’t be cast as a ritual.`);
    if (s.combat) tx.refuse('A ritual takes 10 minutes longer than normal; that doesn’t fit in combat.');
  }
  if (!focusReady(def, s)) tx.refuse(def.spellcasting.focusNote, 'needs-focus');
  // Somatic components need a free hand; the hand holding a focus also works when the spell has a material component (PHB p. 203).
  // An artificer always casts through a focus, so the focus hand covers it.
  if (!def.spellcasting.focusRequired && /(^|,\s*)S\b/.test(sp.components) && !hasFreeHand(s)) {
    const focusInHand = [s.hands.left, s.hands.right].some(id => handItem(def, s, id)?.focus);
    if (!(focusInHand && /(^|,\s*)M\b/.test(sp.components))) tx.refuse(`${sp.name} has a somatic component: free a hand first (stow or drop something).`, 'needs-free-hand');
  }
  if (sp.time === 'minute' && s.combat) tx.refuse(`${sp.name} takes ${formatDuration(sp.castSeconds ?? MINUTE)} to cast; that doesn’t fit in a combat round.`);
  const c = s.combat;
  if (c && sp.time !== 'reaction' && sp.time !== 'minute' && !c.turn) tx.refuse('It isn’t your turn. Ready the spell if you want to cast it on a trigger.');
  const conflict = bonusSpellConflict(s, sp);
  if (conflict) tx.refuse(conflict);
  if (a.readied && sp.time !== 'action') tx.refuse('Only spells with a casting time of one action can be readied.');
  // Slot
  let slot = 0;
  if (sp.level > 0 && !ritual) {
    if (a.slot !== undefined && !Number.isInteger(a.slot)) tx.refuse('A spell slot level is a whole number.', 'invalid-input');
    const want = a.slot ?? lowestSlot(s, sp.level);
    if (want === null) tx.refuse(`No ${ordinal(sp.level)}-level or higher slots left.`, 'no-slot');
    if (want < sp.level || want > s.slots.length) tx.refuse(`${sp.name} needs a slot of ${ordinal(sp.level)} level or higher.`, 'no-slot');
    if (s.slots[want - 1] < 1) tx.refuse(`No ${ordinal(want)}-level slots left.`, 'no-slot');
    slot = want;
  }
  const label = `Cast ${sp.name}`;
  if (a.readied) tx.spend('action', `Ready ${sp.name}`);
  else if (sp.time === 'action' || sp.time === 'bonus' || sp.time === 'reaction') tx.spend(sp.time, label);
  // Casting a spell ends your own Invisibility (a new casting on someone else included: you cast a spell).
  tx.endSelfInvisibility('you cast a spell');
  if (!a.readied) tx.endConditionsOn('cast');
  // Speaking a verbal component is audible; an attack spell gives away your position when it's made.
  const loud = /(^|,\s*)V\b/.test(sp.components);
  if (s.hidden && (loud || (sp.attack && !a.readied))) { s.hidden = false; tx.log('combat', loud ? 'Casting aloud gave away your position.' : 'The attack gave away your position.'); }
  const longCast = sp.time === 'minute' || ritual;
  if (longCast && s.conc) tx.endConc('casting a spell longer than an action needs your concentration');
  if (slot) s.slots[slot - 1] -= 1;
  if (c?.turn) c.spells.push({ level: sp.level, time: sp.time });
  if (!c) {
    const secs = (sp.time === 'minute' ? sp.castSeconds ?? MINUTE : 0) + (ritual ? 10 * MINUTE : 0);
    if (secs) tx.advance(secs);
  }
  const via = slot ? ` (${ordinal(slot)}-level slot)` : ritual ? ' as a ritual' : '';
  if (a.readied) {
    const trigger = clean(a.readied.trigger, 160);
    if (!trigger) tx.refuse('Name the trigger for the readied spell.');
    if (s.conc) tx.endConc(`holding the readied ${sp.name}`);
    s.conc = { spell: sp.name, slot, startedAt: s.clock.now, endsAt: s.clock.now + ROUND, target: a.target ?? null, readied: true };
    s.readied = { trigger, response: `Release ${sp.name}`, attack: !!sp.attack, spell: sp.name, at: s.clock.now };
    tx.log('cast', `Readied ${sp.name}${via}: release it with your reaction when ${trigger}. Holding it takes concentration.`);
    return;
  }
  if (sp.conc) {
    if (s.conc) tx.endConc(`you began concentrating on ${sp.name}`);
    const target = sp.targets === 'self-or-other' ? a.target ?? 'self' : sp.targets === 'other' ? 'other' : null;
    s.conc = { spell: sp.name, slot, startedAt: s.clock.now, endsAt: sp.durationSec ? s.clock.now + sp.durationSec : null, target };
    if (sp.selfInvisible && target === 'self') tx.addCondition('invisible', s.conc.endsAt, `spell:${sp.name}`);
  }
  if (sp.acBonus) tx.addEffect({ name: sp.name, tag: 'shield', endsAt: s.clock.now + ROUND, until: 'start-of-turn', ac: sp.acBonus });
  if (sp.effect) tx.addEffect({ name: sp.effect.name, tag: 'spell', endsAt: s.clock.now + sp.effect.durationSec });
  tx.log('cast', `${label}${via}${sp.conc && s.conc ? ` — concentrating until ${formatClock(s.conc.endsAt ?? s.clock.now)}` : ''}.`);
  tx.notice = sp.summary;
}

/** The weapon is in hand (both hands for a two-handed one), loaded, and has ammunition. */
function weaponReady(tx: Tx, at: CharacterDef['attacks'][number]): void {
  const { def, s } = tx;
  if (at.requires) {
    const item = handItem(def, s, at.requires);
    const inHand = s.hands.left === at.requires || s.hands.right === at.requires;
    if (!inHand) tx.refuse(`Draw the ${item?.label ?? at.name} first.`, 'needs-free-hand');
    if (item?.hands === 2 && !(s.hands.left === at.requires && s.hands.right === at.requires)) tx.refuse(`${item.label} needs both hands.`, 'needs-free-hand');
    // Loading a one-handed weapon needs a free hand for the ammunition (PHB p.146).
    if (at.ammo && item?.hands !== 2 && !hasFreeHand(s)) tx.refuse(`Loading the ${item?.label.toLowerCase() ?? at.name} takes a free hand (PHB p.146): stow or drop what’s in your other hand.`, 'needs-free-hand');
  }
  if (at.ammo && (s.resources[at.ammo] ?? 0) < 1) tx.refuse(`Out of ${def.resources.find(r => r.id === at.ammo)?.short ?? 'ammunition'}.`, 'no-ammo');
}

function attack(tx: Tx, a: Extract<Action, { type: 'attack' }>): void {
  const { def, s } = tx;
  const at = def.attacks.find(x => x.id === a.attack);
  if (!at) tx.refuse('Unknown attack.', 'unknown');
  tx.requireAct('attack');
  const props = at.properties ?? [];
  if (a.thrown && !props.includes('thrown')) tx.refuse(`${at.name} isn’t a thrown weapon.`);
  weaponReady(tx, at);
  // An opportunity attack is one melee attack (PHB p. 195).
  if (a.opportunity && (!at.melee || a.thrown)) tx.refuse(`An opportunity attack is a melee attack: ${at.name} can’t make one${a.thrown ? ' thrown' : ''}.`);
  if (a.opportunity && a.offhand) tx.refuse('An opportunity attack uses your reaction, not the off-hand bonus attack.');
  const c = s.combat;
  let more = '';
  if (a.opportunity) tx.spend('reaction', `Opportunity attack: ${at.name}`);
  else if (a.offhand) {
    // Two-weapon fighting (PHB p.195): after the Attack action with a light melee weapon in one hand,
    // a bonus action attack with a different light melee weapon in the other.
    if (!c) tx.refuse('The off-hand attack is a bonus action in combat.', 'not-in-combat');
    if (!at.melee || !props.includes('light') || !at.requires) tx.refuse(`The off-hand attack needs a light melee weapon; ${at.name} isn’t one.`);
    const other = s.hands.left === at.requires ? s.hands.right : s.hands.left;
    const otherLight = def.attacks.some(x => x.requires === other && x.requires !== at.requires && x.melee && (x.properties ?? []).includes('light'));
    if (!otherLight) tx.refuse('Two-weapon fighting needs a light melee weapon in each hand.', 'needs-free-hand');
    if (!c.lightAttack) tx.refuse('Two-weapon fighting follows the Attack action made with a light melee weapon. Attack with the other one first.');
    tx.spend('bonus', `Off-hand attack: ${at.name}`);
    more = ' — off hand: no ability modifier on the damage unless it’s negative';
  } else if (c) {
    const per = Math.max(1, Math.floor(def.attacksPerAction ?? 1));
    if (c.action && c.attacks > 0) {
      // Another attack inside the same Attack action (Extra Attack).
      if (props.includes('loading') && c.loadingShot) tx.refuse(`${at.name} is a loading weapon: one shot per action, however many attacks you get (PHB p.147).`);
      c.attacks -= 1;
    } else {
      tx.spend('action', `Attack: ${at.name}`);
      c.attacks = per - 1;
      c.loadingShot = false;
      c.lightAttack = false;
    }
    if (props.includes('loading')) c.loadingShot = true;
    if (at.melee && props.includes('light')) c.lightAttack = true;
    if (c.attacks > 0) more = ` — ${c.attacks} more attack${c.attacks === 1 ? '' : 's'} in this action`;
  }
  if (at.ammo) { s.resources[at.ammo] -= 1; s.ammoFired[at.ammo] = (s.ammoFired[at.ammo] ?? 0) + 1; }
  // A thrown weapon leaves your hand: getting it back is a pick-up.
  if (a.thrown && at.requires) {
    for (const side of ['left', 'right'] as const) if (s.hands[side] === at.requires) s.hands[side] = null;
    s.dropped = [...(s.dropped ?? []).filter(x => x !== at.requires), at.requires];
  }
  tx.endSelfInvisibility('you attacked');
  tx.endConditionsOn('attack');
  s.hidden = false;
  const kind = a.opportunity ? 'Opportunity attack' : a.offhand ? 'Off-hand attack' : a.thrown ? 'Thrown' : 'Attack';
  tx.log('combat', `${kind}: ${at.name} (d20${signed(attackBonus(def, at))})${more}.`);
}

/** Validated turn bounds, repeat saves and early ends for a new condition. */
function conditionExtras(tx: Tx, a: Extract<Action, { type: 'toggleCondition' }>): Pick<ActiveCondition, 'until' | 'save' | 'endsOn'> {
  const out: Pick<ActiveCondition, 'until' | 'save' | 'endsOn'> = {};
  if (a.until) {
    const { boundary, turns } = a.until;
    if ((boundary !== 'start' && boundary !== 'end') || !Number.isInteger(turns) || turns < 1 || turns > 100) tx.refuse('A turn bound is the start or end of one of your next turns (1–100).', 'invalid-input');
    // "Until the end of your next turn", given during your own turn, outlasts the end of this one.
    out.until = { boundary, turns: turns + (boundary === 'end' && tx.s.combat?.turn ? 1 : 0) };
  }
  if (a.save) {
    const { ability, dc, when } = a.save;
    if (!ABILITIES.some(x => x.id === ability) || !Number.isInteger(dc) || dc < 1 || dc > 40 || (when !== 'start' && when !== 'end')) tx.refuse('A repeat save needs an ability, a DC from 1 to 40, and the start or end of your turn.', 'invalid-input');
    out.save = { ability: ability as Ability, dc, when, ...(a.save.magic === true ? { magic: true } : {}) };
  }
  // Defaults: the Invisibility spell ends when you attack or cast; magical sleep ends when you take damage.
  const endsOn = a.endsOn ?? (a.condition === 'invisible' ? ['attack', 'cast'] : a.condition === 'unconscious' ? ['damage'] : undefined);
  const ok = [...new Set((endsOn ?? []).filter(x => x === 'damage' || x === 'attack' || x === 'cast'))];
  if (ok.length) out.endsOn = ok;
  return out;
}

/** At the start or end of your turn: count down turn-bound conditions and queue their repeat saves. */
function turnBoundary(tx: Tx, boundary: 'start' | 'end'): void {
  const s = tx.s;
  const over: ActiveCondition[] = [];
  for (const c of s.conditions) {
    if (c.until?.boundary !== boundary) continue;
    c.until = { boundary, turns: c.until.turns - 1 };
    if (c.until.turns <= 0) over.push(c);
  }
  if (over.length) {
    s.conditions = s.conditions.filter(c => !over.includes(c));
    for (const c of over) tx.log('condition', `${label(c.id)} ended (${boundary} of your turn).`, 'good');
  }
  for (const c of s.conditions) {
    if (c.save?.when === boundary && !s.conditionSaves.some(x => x.condition === c.id)) s.conditionSaves.push({ condition: c.id, ability: c.save.ability, dc: c.save.dc, ...(c.save.magic ? { magic: true } : {}) });
  }
}

const saveNotice = (s: CharacterState) =>
  s.conditionSaves.map(x => `Roll a ${ABILITIES.find(a => a.id === x.ability)?.name ?? x.ability.toUpperCase()} save, DC ${x.dc}, to end ${label(x.condition).toLowerCase()}.`).join(' ');

/** Close an open short rest: Song of Rest's die for whoever spent Hit Dice (PHB p. 54), then back on the road. */
function closeRest(tx: Tx, why?: string, songFace?: number): void {
  const { s } = tx;
  const r = s.rest;
  if (!r) return;
  if (r.song && !r.songUsed && r.spent > 0 && DIE.test(r.song) && !isDead(s)) {
    const sides = Number(r.song.slice(1));
    if (songFace !== undefined && (!Number.isInteger(songFace) || songFace < 1 || songFace > sides)) {
      tx.refuse(`Enter the ${r.song} face (1–${sides}).`, 'invalid-input');
    }
    const label = `Song of Rest (${r.song})`;
    const extra = songFace ?? tx.rollDie(sides, label);
    if (songFace !== undefined) tx.rolls.push({ label, physical: true, detail: `${r.song}[${extra}]`, total: extra });
    r.songUsed = true;
    const before = s.hp;
    tx.heal(extra, 'Song of Rest');
    r.healed += s.hp - before;
    tx.log('rest', `Song of Rest: +${s.hp - before} HP (rolled ${extra}).`, 'good');
  }
  tx.log('rest', `${why ? `Rest over (${why})` : 'Back on the road'}${r.spent ? ` after spending ${r.spent} Hit ${r.spent === 1 ? 'Die' : 'Dice'} for ${r.healed} HP` : ''}.`);
  s.rest = null;
}

function combatAction(tx: Tx, a: Extract<Action, { type: 'combatAction' }>): void {
  const { def, s } = tx;
  tx.requireAct();
  const text = clean(a.text, 160);
  switch (a.kind) {
    case 'dash':
    case 'disengage': {
      if (!s.combat) tx.refuse(`${a.kind === 'dash' ? 'Dash' : 'Disengage'} only matters in initiative.`);
      tx.spend('action', a.kind === 'dash' ? 'Dash' : 'Disengage');
      s.combat[a.kind] = true;
      tx.log('combat', a.kind === 'dash' ? `Dash: up to ${moveRemaining(def, s)} ft left this turn.` : 'Disengage: your movement doesn’t provoke opportunity attacks this turn.');
      return;
    }
    case 'dodge': {
      tx.spend('action', 'Dodge');
      tx.addEffect({ name: 'Dodge', tag: 'dodge', endsAt: s.clock.now + ROUND, until: 'start-of-turn' });
      tx.log('combat', 'Dodge: attacks against you have disadvantage and you make DEX saves with advantage until your next turn.');
      if (speed(def, s) === 0) tx.notice = 'Your speed is 0, so Dodge gives no benefit right now.';
      return;
    }
    case 'help': {
      const who = text || 'an ally';
      tx.spend('action', `Help ${who}`);
      tx.addEffect({ name: `Helping ${who}`, tag: 'help', endsAt: s.clock.now + ROUND, until: 'start-of-turn' });
      tx.log('combat', `Help: ${who} has advantage on their next check, or next attack on a creature within 5 ft of you, before your next turn.`);
      return;
    }
    case 'hide': {
      tx.spend('action', 'Hide');
      s.hidden = !!a.success;
      tx.log('combat', a.success ? 'Hidden: attacking or being found reveals you.' : 'Tried to hide but you’re not hidden.');
      return;
    }
    case 'search': tx.spend('action', `Search${text ? `: ${text}` : ''}`); tx.log('combat', `Search${text ? ` (${text})` : ''}.`); return;
    case 'improvise': if (!text) tx.refuse('Describe what you try.'); tx.spend('action', text); tx.log('combat', `Improvised: ${text}.`); return;
    case 'use-object': {
      tx.spend('action', `Use an Object${text ? `: ${text}` : ''}`);
      if (a.consume) {
        const item = s.inventory.find(i => i.id === a.consume);
        if (!item || item.quantity < 1) tx.refuse(item ? `No ${item.name} left.` : 'That item isn’t in the satchel.', 'no-resource');
        // The line stays at 0 so it can be restocked; remove it from the satchel if it's gone for good.
        item.quantity -= 1;
        tx.log('item', `Used ${item.name} (${item.quantity} left).`);
      } else tx.log('item', `Use an Object${text ? `: ${text}` : ''}.`);
      return;
    }
    case 'stabilize-other': {
      const who = text || 'an ally';
      if (a.useKit) {
        const kit = stabilizeKit(def);
        if (!kit || (s.resources[kit.id] ?? 0) < 1) tx.refuse('No healer’s kit uses left.');
        tx.spend('action', `Stabilise ${who}`);
        s.resources[kit.id] -= 1;
        tx.log('combat', `Stabilised ${who} with the healer’s kit (${s.resources[kit.id]} uses left).`, 'good');
        return;
      }
      tx.spend('action', `Stabilise ${who}`);
      tx.log('combat', a.success ? `Stabilised ${who} (Medicine DC 10).` : `Failed to stabilise ${who}.`, a.success ? 'good' : 'bad');
      return;
    }
    case 'grapple':
    case 'shove': {
      const who = text || 'the target';
      if (a.kind === 'grapple' && !hasFreeHand(s)) tx.refuse('Grappling needs a free hand.');
      tx.spend('action', `${a.kind === 'grapple' ? 'Grapple' : 'Shove'} ${who}`);
      tx.endSelfInvisibility('you attacked');
      s.hidden = false;
      if (a.kind === 'grapple' && a.success) s.grappling = { target: who, dragging: false };
      tx.log('combat', `${a.kind === 'grapple' ? 'Grapple' : 'Shove'} ${who}: ${a.success ? 'success' : 'failed'}.`);
      return;
    }
    case 'escape': {
      // An action to escape a grapple (PHB p.195) or a restraint such as a net or Web (a STR check).
      const from = a.escapeFrom ?? (s.conditions.some(c => c.id === 'grappled') ? 'grappled' : 'restrained');
      if (!s.conditions.some(c => c.id === from)) tx.refuse(`You aren’t ${from}.`);
      tx.spend('action', from === 'grappled' ? 'Escape a grapple' : 'Break free');
      if (a.success) { tx.removeCondition(from); tx.afterConditionChange(); }
      tx.log('combat', a.success ? (from === 'grappled' ? 'Escaped the grapple.' : 'Broke free: no longer restrained.') : `Still ${from}.`, a.success ? 'good' : 'bad');
      return;
    }
  }
}

function hands(tx: Tx, a: Extract<Action, { type: 'equip' | 'stow' | 'drop' | 'pickUp' }>): void {
  const { def, s } = tx;
  const c = s.combat;
  const spendInteraction = (kind: 'draw' | 'stow' | 'swap', what: string, via: Via, item?: { donAction?: boolean; label: string } | null) => {
    // Unconscious or incapacitated hands can't draw or stow, in combat or out of it.
    tx.requireAct(kind === 'stow' ? 'stow anything' : 'draw anything');
    if (!c) return;
    if (!c.turn) tx.refuse('Draw and stow items on your turn.', 'not-your-turn');
    // Donning or doffing a shield takes an action (PHB p. 146).
    if (item?.donAction) {
      if (via !== 'action') tx.refuse(`${kind === 'draw' ? 'Donning' : 'Doffing'} ${item.label.toLowerCase()} takes an action (PHB p. 146), not a free interaction.`, 'needs-action');
      tx.spend('action', `${kind === 'draw' ? 'Don' : 'Doff'} ${item.label}`);
      return;
    }
    if (via === 'action') { tx.spend('action', `Use an Object: ${what}`); return; }
    if (def.houseRules.freeDrawStow) {
      if (kind === 'swap') {
        if (c.draw || c.stow) tx.refuse(`A swap uses your free stow and your free draw, and one of them is used this turn. Spend your action, or wait for your next turn.`, 'used:object');
        c.draw = true; c.stow = true;
        return;
      }
      if (c[kind]) tx.refuse(`Your free item ${kind} is used this turn. Spend your action, or wait for your next turn.`, 'used:object');
      c[kind] = true;
    } else {
      if (c.object) tx.refuse(kind === 'swap'
        ? 'Your free object interaction is used this turn: switching weapons again costs your action.'
        : 'Your free object interaction is used this turn. Spend your action to do this.', 'used:object');
      c.object = true;
    }
  };
  if (a.type === 'drop') {
    const id = s.hands[a.hand];
    if (!id) tx.refuse(`Your ${a.hand} hand is empty.`);
    const item = handItem(def, s, id);
    // A strapped-on shield doesn't fall away: doffing it takes an action (PHB p. 146).
    if (item?.donAction) tx.refuse(`${item.label} is strapped on: doffing it takes an action (PHB p. 146). Stow it with your action instead.`, 'needs-action');
    if (s.hands.left === id && s.hands.right === id) { s.hands.left = null; s.hands.right = null; } else s.hands[a.hand] = null;
    if (id !== 'cannon') s.dropped = [...(s.dropped ?? []).filter(x => x !== id), id];
    tx.log('item', `Dropped ${item?.label ?? 'the item'} (no action needed). Picking it up takes an interaction.`);
    return;
  }
  if (a.type === 'pickUp') {
    if (!(s.dropped ?? []).includes(a.item)) tx.refuse('That isn’t lying on the ground.');
    const item = handItems(def, s).find(h => h.id === a.item);
    if (!item) tx.refuse('That item isn’t available any more.');
    const hand: Hand = a.hand ?? (s.hands.right === null ? 'right' : 'left');
    if (item.hands === 2 ? s.hands.left || s.hands.right : s.hands[hand]) tx.refuse(item.hands === 2 ? `Both hands must be empty to pick up ${item.label}.` : `Your ${hand} hand is holding something.`, 'needs-free-hand');
    tx.requireAct('pick anything up');
    // Picking an item up is an object interaction (PHB p.190), or the Use an Object action when that's spent.
    if (c) {
      if (!c.turn) tx.refuse('Pick things up on your turn.', 'not-your-turn');
      if ((a.via ?? 'free') === 'action') tx.spend('action', `Use an Object: pick up ${item.label}`);
      else {
        if (c.object) tx.refuse('Your free object interaction is used this turn. Spend your action to pick it up.', 'used:object');
        c.object = true;
      }
    }
    s.dropped = s.dropped.filter(x => x !== item.id);
    if (item.hands === 2) { s.hands.left = item.id; s.hands.right = item.id; } else s.hands[hand] = item.id;
    tx.log('item', `Picked up ${item.label}${item.hands === 2 ? '' : ` in your ${hand} hand`}.`);
    return;
  }
  if (a.type === 'stow') {
    const id = s.hands[a.hand];
    if (!id) tx.refuse(`Your ${a.hand} hand is already empty.`);
    const item = handItem(def, s, id);
    const both = s.hands.left === id && s.hands.right === id;
    spendInteraction('stow', `stow ${item?.label ?? 'item'}`, a.via ?? 'free', item);
    if (both) { s.hands.left = null; s.hands.right = null; } else s.hands[a.hand] = null;
    tx.log('item', `Stowed ${item?.label ?? 'the item'}${both ? ' from both hands' : ` from your ${a.hand} hand`}.`);
    return;
  }
  const item = handItems(def, s).find(h => h.id === a.item);
  if (!item) tx.refuse('That item isn’t available.', 'unknown');
  if (s.hands.left === item.id || s.hands.right === item.id) tx.refuse(`${item.label} is already in hand.`);
  if (item.dropped) tx.refuse(`${item.label} is on the ground where you dropped it: pick it up instead.`);
  // What has to leave the hands first: the item in that hand, or for a two-handed item whatever is held.
  const out = [...new Set(item.hands === 2 ? [s.hands.left, s.hands.right] : [s.hands[a.hand]])].filter((id): id is string => !!id);
  if (out.length && !a.swap) {
    if (item.hands === 2) tx.refuse(`Both hands must be empty to hold ${item.label}.`, 'needs-free-hand');
    tx.refuse(`Your ${a.hand} hand is holding something. Stow it first, or swap it.`, 'needs-free-hand');
  }
  if (!out.length) {
    spendInteraction('draw', `draw ${item.label}`, a.via ?? 'free', item);
    if (item.hands === 2) { s.hands.left = item.id; s.hands.right = item.id; } else s.hands[a.hand] = item.id;
    tx.log('item', `Drew ${item.label}${item.hands === 2 ? ' in both hands' : ` in your ${a.hand} hand`}.`);
    return;
  }
  // A swap: one thing out, the new thing in, as one interaction.
  if (out.length > 1) tx.refuse(`Both hands hold something. A swap trades one item for another: stow one first.`, 'needs-free-hand');
  const old = handItem(def, s, out[0]);
  const oldLabel = old?.label ?? 'what you held';
  if (old?.donAction || item.donAction) tx.refuse(`${(old?.donAction ? old : item)!.label} is donned or doffed with an action (PHB p. 146), not swapped. Do that on its own.`, 'needs-action');
  spendInteraction('swap', `swap ${oldLabel} for ${item.label}`, a.via ?? 'free', item);
  for (const side of ['left', 'right'] as const) if (s.hands[side] === out[0]) s.hands[side] = null;
  if (item.hands === 2) { s.hands.left = item.id; s.hands.right = item.id; } else s.hands[a.hand] = item.id;
  tx.log('item', `Swapped ${oldLabel} for ${item.label}${item.hands === 2 ? ' (both hands)' : ` in your ${a.hand} hand`}.`);
}

/** Apply several actions in order; stops at the first refusal. */
export function applyAll(def: CharacterDef, state: CharacterState, actions: Action[], rng: Rng = defaultRng): Result {
  let cur = state;
  const events: GameEvent[] = [], rolls: EngineRoll[] = [];
  let notice: string | undefined;
  for (const act of actions) {
    const r = apply(def, cur, act, rng);
    if (!r.ok) return { ...r, state };
    cur = r.state;
    events.push(...r.events);
    rolls.push(...r.rolls);
    notice = r.notice ?? notice;
  }
  return { ok: true, state: cur, events, rolls, ...(notice ? { notice } : {}) };
}
