/**
 * Derived numbers: everything computed from the definition plus state.
 * No mutation here — the engine and the UI both read through these.
 */
import { ABILITIES, Ability, Condition, DAY, HOUR, INCAPACITATING, IMMOBILISING, mod, proficiency, SKILLS, bonus as asBonus } from './core';
import { AttackDef, CharacterDef, HandItemDef, ResourceDef, SpellDef } from './defs';
import { CharacterState, ModRoll } from './state';

export interface Numbers {
  prof: number;
  mods: Record<Ability, number>;
  saves: Record<Ability, number>;
  /** Plain ability checks: the modifier plus Jack of All Trades. */
  checks: Record<Ability, number>;
  skills: { name: string; ability: Ability; rank: 0 | 1 | 2; bonus: number }[];
  tools: { id: string; name: string; ability: Ability; expertise: boolean; bonus: number; note?: string }[];
  initiative: number;
  passivePerception: number;
  passiveInvestigation: number;
  passiveInsight: number;
  spellDc: number;
  spellAttack: number;
  sanityMax: number | null;
  /** Jack of All Trades bonus on untrained checks (0 when absent). */
  half: number;
}

export function numbers(def: CharacterDef): Numbers {
  const prof = proficiency(def.level);
  const mods = Object.fromEntries(ABILITIES.map(a => [a.id, mod(def.scores[a.id])])) as Record<Ability, number>;
  const half = def.jackOfAllTrades ? Math.floor(prof / 2) : 0;
  const skills = SKILLS.map(s => {
    const rank = def.skills[s.name] ?? 0;
    return { name: s.name, ability: s.ability, rank, bonus: mods[s.ability] + (rank ? prof * rank : half) };
  });
  const sk = (name: string) => skills.find(s => s.name === name)!.bonus;
  const saves = Object.fromEntries(ABILITIES.map(a => [a.id, mods[a.id] + (def.saveProf.includes(a.id) ? prof : 0) + def.saveBonus])) as Record<Ability, number>;
  const checks = Object.fromEntries(ABILITIES.map(a => [a.id, mods[a.id] + half])) as Record<Ability, number>;
  return {
    prof, mods, saves, checks, skills, half,
    tools: def.tools.map(t => ({ ...t, bonus: mods[t.ability] + prof * (t.expertise ? 2 : 1) })),
    initiative: mods.dex + half,
    passivePerception: 10 + sk('Perception'),
    passiveInvestigation: 10 + sk('Investigation'),
    passiveInsight: 10 + sk('Insight'),
    spellDc: 8 + prof + mods[def.spellcasting.ability],
    spellAttack: prof + mods[def.spellcasting.ability],
    sanityMax: def.houseRules.sanity ? Math.max(0, 5 + mods.wis) : null,
    // Ability checks with tools use the tool's ability; expertise doubles proficiency.
  };
}

const deepFreeze = <T>(o: T): T => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
};

const cache = new WeakMap<CharacterDef, Numbers>();
/** The definition's numbers, frozen: callers can't change the shared copy by accident. */
export function nums(def: CharacterDef): Numbers {
  let n = cache.get(def);
  if (!n) { n = deepFreeze(numbers(def)); cache.set(def, n); }
  return n;
}

const itemHeld = (s: Pick<CharacterState, 'inventory'>, id: string) => s.inventory.some(i => i.id === id && i.quantity > 0);

/** The flat save bonus right now: an item that grants it (a Cloak of Protection) has to still be in the satchel. */
export function saveBonus(def: CharacterDef, s: Pick<CharacterState, 'inventory'>): number {
  return !def.saveBonusItem || itemHeld(s, def.saveBonusItem) ? def.saveBonus : 0;
}

const nowCache = new WeakMap<CharacterDef, Map<number, Numbers>>();
/** Numbers for the character as they are now: saves drop an item bonus whose item is gone. */
export function numsNow(def: CharacterDef, s: Pick<CharacterState, 'inventory'>): Numbers {
  const base = nums(def);
  const lost = def.saveBonus - saveBonus(def, s);
  if (!lost) return base;
  let byLost = nowCache.get(def);
  if (!byLost) { byLost = new Map(); nowCache.set(def, byLost); }
  let n = byLost.get(lost);
  if (!n) {
    n = deepFreeze({ ...base, saves: Object.fromEntries(ABILITIES.map(a => [a.id, base.saves[a.id] - lost])) as Record<Ability, number> });
    byLost.set(lost, n);
  }
  return n;
}

export const hasCondition = (s: CharacterState, id: string) => s.conditions.some(c => c.id === id);

/** Hit point maximum after exhaustion level 4 (2014: halved). */
/** Exhaustion 4 halves it (PHB p.291); life drain lowers it until a long rest. */
export function hpMax(def: CharacterDef, s: Pick<CharacterState, 'exhaustion'> & Partial<Pick<CharacterState, 'hpMaxReduction'>>): number {
  return Math.max(0, (s.exhaustion >= 4 ? Math.floor(def.hpMax / 2) : def.hpMax) - (s.hpMaxReduction ?? 0));
}

export const isDead = (s: CharacterState) => s.death.dead || s.exhaustion >= 6;
export const isDying = (s: CharacterState) => !isDead(s) && s.hp <= 0 && !s.death.stable;
export const isDown = (s: CharacterState) => s.hp <= 0 || isDead(s);

/** Incapacitated: can't take actions or reactions (PHB appendix A). */
export function incapacitated(s: CharacterState): boolean {
  return isDown(s) || s.conditions.some(c => INCAPACITATING.includes(c.id));
}

export function canAct(s: CharacterState): boolean {
  return !incapacitated(s);
}

export { guessTags, handItem, handItems, itemTags } from './items';
import { handItem, handItems } from './items';

export const holds = (s: CharacterState, id: string) => s.hands.left === id || s.hands.right === id;
const held = (def: CharacterDef, s: CharacterState) => [s.hands.left, s.hands.right].map(id => handItem(def, s, id)).filter((h): h is HandItemDef => !!h);

export const focusReady = (def: CharacterDef, s: CharacterState) => !def.spellcasting.focusRequired || held(def, s).some(h => h.focus);
export const toolsReady = (def: CharacterDef, s: CharacterState) => held(def, s).some(h => h.tool);
export const cannonToolsReady = (def: CharacterDef, s: CharacterState) => held(def, s).some(h => h.cannonTool);
export const hasFreeHand = (s: CharacterState) => s.hands.left === null || s.hands.right === null;

export function handSummary(def: CharacterDef, s: CharacterState): string {
  const label = (id: string | null) => id ? handItem(def, s, id)?.label ?? 'Unavailable item' : 'Empty';
  if (s.hands.left && s.hands.left === s.hands.right) return `Both hands: ${label(s.hands.left)}`;
  return `Left: ${label(s.hands.left)} · Right: ${label(s.hands.right)}`;
}

export interface AcPart { label: string; value: number }

export function acBreakdown(def: CharacterDef, s: CharacterState): AcPart[] {
  const n = nums(def);
  const worn = !def.armor.inventoryId || s.inventory.some(i => i.id === def.armor.inventoryId && i.quantity > 0);
  const dex = !worn || def.armor.dexCap === null ? n.mods.dex : Math.min(def.armor.dexCap, n.mods.dex);
  const parts: AcPart[] = [worn ? { label: def.armor.name, value: def.armor.base } : { label: 'Unarmored', value: 10 }];
  if (dex) parts.push({ label: 'DEX', value: dex });
  if (worn && def.armor.bonus) parts.push({ label: 'Armor bonus', value: def.armor.bonus });
  for (const i of def.acItems) if (!i.inventoryId || itemHeld(s, i.inventoryId)) parts.push({ label: i.label, value: i.value });
  const shield = held(def, s).find(h => h.shieldAc);
  if (shield) parts.push({ label: shield.label, value: shield.shieldAc! });
  for (const e of s.effects) {
    const v = (e.ac ?? 0) + (e.mods?.ac ?? 0);
    if (v) parts.push({ label: e.name, value: v });
  }
  const cover = coverBonus(s);
  if (cover) parts.push({ label: s.cover === 'half' ? 'Half cover' : 'Three-quarters cover', value: cover });
  return parts;
}

export const ac = (def: CharacterDef, s: CharacterState) => acBreakdown(def, s).reduce((n, p) => n + p.value, 0);
/** PHB p.196: half cover +2, three-quarters +5, to AC and DEX saves. */
export const coverBonus = (s: Pick<CharacterState, 'cover'>) => s.cover === 'half' ? 2 : s.cover === 'three-quarters' ? 5 : 0;
export const shieldSpellUp = (s: CharacterState) => s.effects.some(e => e.tag === 'shield');

export function speed(def: CharacterDef, s: CharacterState): number {
  if (isDown(s) || s.exhaustion >= 5 || s.conditions.some(c => IMMOBILISING.includes(c.id))) return 0;
  if (s.combat?.surprised && s.combat.turn) return 0;
  let v = def.speed;
  // Effects first (Longstrider +10, Haste ×2, Slow ×½, a set speed), then the halvings.
  for (const e of s.effects) {
    const m = e.mods?.speed;
    if (!m) continue;
    if (m.set !== undefined) v = m.set;
    if (m.add) v += m.add;
    if (m.mult) v = Math.floor(v * m.mult);
  }
  if (s.exhaustion >= 2) v = Math.floor(v / 2);
  if (s.grappling?.dragging) v = Math.floor(v / 2);
  return Math.max(0, v);
}

export function moveLimit(def: CharacterDef, s: CharacterState): number {
  const v = speed(def, s);
  return s.combat?.dash ? v * 2 : v;
}

export const moveRemaining = (def: CharacterDef, s: CharacterState) => Math.max(0, moveLimit(def, s) - (s.combat?.move ?? 0));

// ── Spells ──────────────────────────────────────────────────────────

export function spell(def: CharacterDef, name: string): SpellDef | undefined {
  return def.spells.find(x => x.name === name || x.id === name);
}

export function preparedLimit(def: CharacterDef): number {
  return def.spellcasting.preparedMax ?? def.spells.filter(s => s.level > 0).length;
}

/** Spells the character can cast right now (cantrips, always-prepared, prepared or known). */
export function castable(def: CharacterDef, s: CharacterState): SpellDef[] {
  if (def.spellcasting.kind === 'none') return [];
  if (def.spellcasting.kind === 'known') return def.spells;
  return def.spells.filter(x => x.level === 0 || x.always || s.prepared.includes(x.name));
}

/** Castable now; with `ritual`, a ritual caster who casts from a book (a wizard) needn't have it prepared. */
export const isCastable = (def: CharacterDef, s: CharacterState, sp: SpellDef, ritual = false) =>
  castable(def, s).some(x => x.name === sp.name) || (ritual && !!sp.ritual && def.spellcasting.ritual === 'book');

/**
 * Prepared casters change their list when they finish a long rest (PHB p. 79):
 * the app allows it for the hour after one ends, outside combat.
 */
export function prepareWindowOpen(s: CharacterState): boolean {
  const end = s.clock.lastLongRestEnd;
  return !s.combat && end !== null && s.clock.now - end <= HOUR;
}

/** Seconds until the 24-hour rule allows another long rest (PHB p. 186); 0 = allowed now. */
export function longRestIn(s: CharacterState): number {
  const last = s.clock.lastLongRest;
  return last === null ? 0 : Math.max(0, last + DAY - s.clock.now);
}

/** Arcane Firearm's extra die for this spell, when it qualifies and the firearm is in hand. */
export function firearmDie(def: CharacterDef, s: CharacterState, sp: SpellDef): string | null {
  const f = def.arcaneFirearm;
  return sp.firearm && f && holds(s, f.item) ? f.die : null;
}

/**
 * How something you're about to do can undo your own concentration spell:
 * a push moves creatures out of a zone (Thunderwave out of Web), damage frees
 * creatures from an effect that damage ends or re-saves (Shatter on Hypnotic Pattern).
 */
export function concRisk(def: CharacterDef, s: CharacterState, act: { push?: number; damaging: boolean }): string | null {
  const c = s.conc;
  if (!c || c.readied) return null;
  const cs = spell(def, c.spell);
  if (!cs) return null;
  if (act.push && cs.zone) return `Can push creatures out of your ${c.spell}`;
  if (act.damaging && cs.damageEnds) return `Damage can free creatures from your ${c.spell}`;
  return null;
}

/** Lowest slot level (1-based) at or above `level` with a slot left, or null. */
export function lowestSlot(s: CharacterState, level: number): number | null {
  for (let i = Math.max(0, level - 1); i < s.slots.length; i++) if (s.slots[i] > 0) return i + 1;
  return null;
}

/**
 * The 2014 bonus-action spell rule (PHB p. 202): a turn with a bonus-action
 * spell allows no other spell except a cantrip with a casting time of one
 * action — in either order. Only applies during your own turn.
 */
export function bonusSpellConflict(s: CharacterState, sp: SpellDef): string | null {
  const c = s.combat;
  if (!c?.turn || !c.spells.length) return null;
  const actionCantrip = (lvl: number, t: string) => lvl === 0 && t === 'action';
  if (sp.time === 'bonus' && c.spells.some(x => !actionCantrip(x.level, x.time))) {
    return 'You already cast a spell this turn that isn’t an action cantrip, so you can’t cast a bonus-action spell now.';
  }
  if (c.spells.some(x => x.time === 'bonus') && !actionCantrip(sp.level, sp.time)) {
    return 'After a bonus-action spell, the only other spell you can cast this turn is a cantrip with a casting time of one action.';
  }
  return null;
}

// ── Attacks ─────────────────────────────────────────────────────────

/** The resource the Stabilise action can spend instead of a Medicine check (a healer's kit). */
export const stabilizeKit = (def: CharacterDef): ResourceDef | undefined => def.resources.find(r => r.stabilizes);

export function attackBonus(def: CharacterDef, a: AttackDef): number {
  const n = nums(def);
  return n.mods[a.ability] + (a.proficient ? n.prof : 0) + (a.magic ?? 0);
}

/** PHB p.196: a critical hit rolls all of the attack's damage dice twice — every dice term, not just the first. */
export const critDice = (spec: string) => spec.replace(/(\d*)d(\d+)/g, (_, c: string, sides: string) => `${Number(c || 1) * 2}d${sides}`);

/** Damage dice for an attack. `offhand`: two-weapon fighting adds no ability modifier unless it's negative (PHB p.195). */
export function damageSpec(def: CharacterDef, a: AttackDef, crit = false, offhand = false): string {
  const n = nums(def);
  const m = (offhand ? Math.min(0, n.mods[a.ability]) : n.mods[a.ability]) + (a.magic ?? 0);
  // PHB p. 195: 1 + STR modifier (never below 0).
  if (a.unarmed) return String(Math.max(0, 1 + n.mods.str + (a.magic ?? 0)));
  const die = crit ? critDice(a.die) : a.die;
  return m ? `${die}${asBonus(m)}` : die;
}

// ── Turn summary ────────────────────────────────────────────────────

export interface TurnLeft { action: boolean; bonus: boolean; reaction: boolean; move: number; object: boolean; draw: boolean; stow: boolean }

export function turnLeft(def: CharacterDef, s: CharacterState): TurnLeft | null {
  const c = s.combat;
  if (!c) return null;
  const able = canAct(s);
  return {
    action: able && !c.action, bonus: able && !c.bonus, reaction: able && !c.reaction,
    move: moveRemaining(def, s), object: able && !c.object,
    draw: def.houseRules.freeDrawStow && able && !c.draw, stow: def.houseRules.freeDrawStow && able && !c.stow,
  };
}

export const cannonMax = (def: CharacterDef) => def.cannon ? def.cannon.hpPerLevel * def.level : 0;

// ── Damage you take: resistance, immunity, vulnerability ───────────

export interface DamageTaken { amount: number; note: string | null }

/**
 * PHB p.197: immunity takes it to 0; resistance halves (rounded down) and vulnerability doubles, each counted once.
 * Petrified gives resistance to all damage (PHB appendix A); effects can add resistances (a potion, Stoneskin).
 */
export function damageTaken(def: CharacterDef, s: CharacterState, amount: number, type?: string): DamageTaken {
  const t = type?.trim().toLowerCase();
  if (!t) return { amount, note: null };
  const listed = (xs?: readonly string[]) => (xs ?? []).some(x => x.toLowerCase() === t || x === 'all');
  if (listed(def.immunities)) return { amount: 0, note: `immune to ${t}` };
  const resistFrom = [
    ...(listed(def.resistances) ? [def.race] : []),
    ...(s.conditions.some(c => c.id === 'petrified') ? ['petrified'] : []),
    ...s.effects.filter(e => listed(e.mods?.resist)).map(e => e.name),
  ];
  const vulnerable = listed(def.vulnerabilities);
  let v = amount;
  if (resistFrom.length) v = Math.floor(v / 2);
  if (vulnerable) v *= 2;
  const note = resistFrom.length && vulnerable ? `resistant (${resistFrom[0]}) and vulnerable to ${t}` : resistFrom.length ? `resistant to ${t} (${resistFrom[0]})` : vulnerable ? `vulnerable to ${t}` : null;
  return { amount: v, note };
}

// ── Roll advice: what conditions, exhaustion and effects do to a roll ──

export type RollKind = 'check' | 'attack' | 'save' | 'ranged-attack' | 'death' | 'initiative';

export interface RollContext {
  /** The character, for its own save advantages (Gnome Cunning, Fey Ancestry). */
  def?: CharacterDef;
  /** Saving against a spell or other magic. */
  vsMagic?: boolean;
  /** What the save would impose: Fey Ancestry gives advantage against being charmed. */
  vs?: Condition;
  /** A ranged attack beyond normal range. */
  longRange?: boolean;
  /** The target is prone: advantage within 5 ft, disadvantage from farther away. */
  targetProne?: boolean;
}

export interface RollAdvice {
  advantage: string[];
  disadvantage: string[];
  autoFail: string[];
  mode: 'normal' | 'advantage' | 'disadvantage';
  /** Dice or flat bonuses to add (Bless +1d4, cover +2 on DEX saves). */
  bonuses: { label: string; add: string }[];
}

/* Append effect bonuses to a base roll without changing the order of physical dice. */
export function rollExtras(advice?: RollAdvice | null): string {
  return (advice?.bonuses ?? []).map(b => /^[+-]/.test(b.add) ? b.add : '+' + b.add).join('');
}

const MOD_KINDS: Record<RollKind, readonly ModRoll[]> = {
  attack: ['attack'], 'ranged-attack': ['attack', 'ranged-attack'], save: ['save'], check: ['check'], death: ['death', 'save'], initiative: ['initiative', 'check'],
};

/** PHB appendix A + exhaustion (p. 291) + your effects: modes the character's own state imposes on a roll. */
export function rollAdvice(s: CharacterState, kind: RollKind, ability?: Ability, ctx: RollContext = {}): RollAdvice {
  const adv: string[] = [], dis: string[] = [], fail: string[] = [], bonuses: RollAdvice['bonuses'] = [];
  const has = (c: string) => s.conditions.some(x => x.id === c);
  const attack = kind === 'attack' || kind === 'ranged-attack';
  const check = kind === 'check' || kind === 'initiative';
  const save = kind === 'save' || kind === 'death';
  // A death save is a saving throw: exhaustion 3+ gives it disadvantage too, and Bless adds to it.
  if (kind === 'death') { if (s.exhaustion >= 3) dis.push('exhaustion 3+'); }
  if (check) {
    if (s.exhaustion >= 1) dis.push('exhaustion 1+');
    if (has('poisoned')) dis.push('poisoned');
    if (has('frightened')) dis.push('frightened (while the source is in sight)');
    if (kind === 'check' && has('blinded')) fail.push('blinded: checks that need sight fail');
    if (kind === 'check' && has('deafened')) fail.push('deafened: checks that need hearing fail');
  }
  if (attack) {
    if (s.exhaustion >= 3) dis.push('exhaustion 3+');
    if (has('poisoned')) dis.push('poisoned');
    if (has('blinded')) dis.push('blinded');
    if (has('prone')) dis.push('prone');
    if (has('restrained')) dis.push('restrained');
    if (has('frightened')) dis.push('frightened (while the source is in sight)');
    if (has('invisible')) adv.push('invisible');
    if (s.hidden) adv.push('hidden: unseen attacker');
    if (kind === 'ranged-attack') {
      if (s.combat?.engaged) dis.push('a hostile creature within 5 ft');
      if (ctx.longRange) dis.push('beyond normal range');
      if (ctx.targetProne) dis.push('target prone, more than 5 ft away');
    } else if (ctx.targetProne) adv.push('target prone, within 5 ft');
  }
  if (kind === 'save') {
    if (s.exhaustion >= 3) dis.push('exhaustion 3+');
    if (ability === 'dex' && has('restrained')) dis.push('restrained');
    if (ability === 'dex' && s.effects.some(e => e.tag === 'dodge')) adv.push('Dodge');
    if ((ability === 'str' || ability === 'dex') && ['paralyzed', 'stunned', 'unconscious', 'petrified'].some(has)) fail.push('automatically fails STR and DEX saves');
    if (ability === 'dex' && s.cover) bonuses.push({ label: s.cover === 'half' ? 'half cover' : 'three-quarters cover', add: String(coverBonus(s)) });
    for (const a of ctx.def?.saveAdvantages ?? []) {
      if (a.abilities && (!ability || !a.abilities.includes(ability))) continue;
      if (a.vs === 'magic' ? ctx.vsMagic : ctx.vs === a.vs) adv.push(a.source);
    }
  }
  // Effects: Bless, Bane, Haste, Slow, a Dodge-like custom effect.
  const on = MOD_KINDS[kind];
  for (const e of s.effects) {
    const m = e.mods;
    if (!m) continue;
    if (m.adv?.some(r => on.includes(r))) adv.push(e.name);
    if (m.dis?.some(r => on.includes(r))) dis.push(e.name);
    if (save && ability && m.advSaves?.includes(ability)) adv.push(e.name);
    if (save && ability && m.disSaves?.includes(ability)) dis.push(e.name);
    for (const d of m.dice ?? []) if (d.on.some(r => on.includes(r))) bonuses.push({ label: e.name, add: d.add });
  }
  const mode = adv.length && !dis.length ? 'advantage' : dis.length && !adv.length ? 'disadvantage' : 'normal';
  return { advantage: adv, disadvantage: dis, autoFail: fail, mode, bonuses };
}
