/**
 * Character definitions: static, code-defined data describing one
 * character at their current level. Everything that changes during play
 * lives in CharacterState instead.
 */
import { Ability, Condition } from './core';

export type CastTime = 'action' | 'bonus' | 'reaction' | 'minute';
export type UseTime = 'action' | 'bonus' | 'reaction' | 'free' | 'minute';

export interface RollDef {
  label: string;
  spec: string;
  kind: 'attack' | 'damage' | 'heal' | 'check' | 'save' | 'temp' | 'other';
  /** Damage type of a damage roll ('fire', 'thunder'…). */
  damageType?: string;
  /** The Arcane Firearm variant of a damage roll: only offered while the firearm is in hand. */
  firearm?: boolean;
  /** A heal roll that restores the character's cannon (Mending on Cannon), not a creature. */
  cannon?: boolean;
}

/** What a spell is for, so lists can rank it: damage, hold or hinder, heal, help an ally, protect yourself, or anything else. */
export type SpellUse = 'attack' | 'control' | 'heal' | 'buff' | 'defense' | 'utility';

export interface SpellDef {
  id: string;
  name: string;
  use: SpellUse;
  /** 0 = cantrip. */
  level: number;
  school: string;
  time: CastTime;
  /** Casting time in seconds when `time` is 'minute' (default 60). */
  castSeconds?: number;
  range: string;
  components: string;
  duration: string;
  /** Tracked duration in seconds. Undefined = instantaneous. */
  durationSec?: number;
  conc?: boolean;
  ritual?: boolean;
  /** Makes an attack roll: reveals a hidden caster and ends their own Invisibility. */
  attack?: boolean;
  save?: Ability;
  /** Always prepared (subclass list) — never counts against the prepared limit. */
  always?: boolean;
  /** One of the character's go-to spells, shown first. */
  featured?: boolean;
  /** Reaction trigger, for reaction spells. */
  trigger?: string;
  /** AC bonus for the caster until the start of their next turn (Shield). */
  acBonus?: number;
  /** When cast on yourself the caster is invisible while it lasts (Invisibility). */
  selfInvisible?: boolean;
  /** Target choice offered when casting. */
  targets?: 'self-or-other' | 'other';
  /** Non-concentration area or effect to track on the clock (e.g. Grease). */
  effect?: { name: string; durationSec: number };
  /** Number of separate attack rolls at a slot level (Scorching Ray). */
  rays?: (slot: number) => number;
  /** Damage roll eligible for Arcane Firearm's extra die. */
  firearm?: boolean;
  /** When cast on yourself: temporary HP at the start of each of your turns, lost when the spell ends (Heroism). */
  selfTempEachTurn?: number;
  /** Feet a creature is pushed on a failed save or hit (Thunderwave 10). */
  push?: number;
  /** Holds creatures in an area (restrained, difficult terrain): a push can move them out (Web). */
  zone?: boolean;
  /** What damage does to an affected creature: 'ends' the effect on it (Hypnotic Pattern) or grants a new 'save' (Hideous Laughter). */
  damageEnds?: 'ends' | 'save';
  /** Conditions the spell can end on its target (Lesser Restoration). */
  cures?: Condition[];
  /** One-line summary of what to roll. */
  summary: string;
  desc: string;
  upcast?: string;
  rolls?: (slot: number) => RollDef[];
}

export interface ResourceUseDef {
  id: string;
  label: string;
  time: UseTime;
  /** Seconds the use takes outside combat (Enthralling Performance = 60). */
  seconds?: number;
  note: string;
  desc?: string;
  roll?: string;
  /** Effect started on use, e.g. an ally holding a Bardic Inspiration die for 10 minutes. */
  effect?: { name: string; durationSec: number; target?: boolean };
  /** Use can't be spent while incapacitated (default true). */
  needsAct?: boolean;
  /** The roll is hit points the target regains (a potion of healing). */
  heals?: boolean;
  /** Gives back your action this turn (Action Surge). */
  grants?: 'action';
  /** Only on another creature, never yourself (Bardic Inspiration, PHB p.53). */
  otherOnly?: boolean;
  /** A creature can hold only one of these at a time (one Bardic Inspiration die). */
  onePerTarget?: boolean;
}

export interface ResourceDef {
  id: string;
  name: string;
  short: string;
  max: number;
  /** 'short' recovers on a short or long rest, 'long' only on a long rest, 'never' never (consumables). */
  recharge: 'short' | 'long' | 'never';
  die?: string;
  /** Ammunition: half of what was fired can be recovered after the fight (PHB p. 146). */
  ammo?: boolean;
  /** Hidden from resource panels (used internally, e.g. the free cannon build). */
  internal?: boolean;
  /** Spent by the Stabilise action to stabilise a creature without a Medicine check (a healer's kit). */
  stabilizes?: boolean;
  desc: string;
  uses: ResourceUseDef[];
}

/** PHB p.147. 'range' = a ranged weapon; 'thrown' melee weapons can also be thrown as a ranged attack. */
export type WeaponProperty = 'ammunition' | 'finesse' | 'heavy' | 'light' | 'loading' | 'range' | 'reach' | 'thrown' | 'two-handed' | 'versatile';

export interface AttackDef {
  id: string;
  name: string;
  ability: Ability;
  proficient: boolean;
  /** Damage dice before the ability modifier. */
  die: string;
  damageType: string;
  /** Weapon properties the rules read: loading needs a free hand to load, light allows two-weapon fighting, thrown throws. */
  properties?: WeaponProperty[];
  range: string;
  /** Can attack in melee, so it can make an opportunity attack (a rapier, a thrown dagger used in hand). */
  melee: boolean;
  note: string;
  /** Resource id spent per attack. */
  ammo?: string;
  /** Hand item that must be held to attack with it. */
  requires?: string;
  /** Unarmed strike: 1 + STR, no dice. */
  unarmed?: boolean;
  /** Extra flat damage (magic weapons). */
  magic?: number;
}

export interface HandItemDef {
  id: string;
  label: string;
  hands: 1 | 2;
  /** Inventory item that must exist for this to be drawable. */
  inventoryId?: string;
  /** Counts as a spellcasting focus. */
  focus?: boolean;
  /** A set of tools (Magical Tinkering, Artificer focus). */
  tool?: boolean;
  /** Smith's or woodcarver's tools (Eldritch Cannon). */
  cannonTool?: boolean;
  /** AC bonus while held (a shield). */
  shieldAc?: number;
  /** A shield is worn, so it isn't dropped when you fall unconscious. */
  worn?: boolean;
  /** Donning or doffing takes an action (a shield, PHB p. 146), never a free interaction. */
  donAction?: boolean;
  /** An inventory item you could hold but rarely draw in play (a letter, a pack): listed apart. */
  incidental?: boolean;
  /** Lying where you dropped or threw it: getting it back is a pick-up (an interaction), not a draw. */
  dropped?: boolean;
}

/**
 * What an inventory item is, so rules never read its name or notes:
 * weapon, shield, spellcasting focus, musical instrument, a set of tools, consumable,
 * worn or attuned (never held), infused (TCoE p.12), two-handed, a container, or other gear.
 */
export type ItemTag = 'weapon' | 'shield' | 'focus' | 'instrument' | 'tool' | 'consumable' | 'worn' | 'attuned' | 'infused' | 'two-handed' | 'container' | 'gear';
export const ITEM_TAGS: readonly ItemTag[] = ['weapon', 'shield', 'focus', 'instrument', 'tool', 'consumable', 'worn', 'attuned', 'infused', 'two-handed', 'container', 'gear'];

export interface InventoryItem {
  id: string;
  name: string;
  quantity: number;
  notes: string;
  /** Unset on items saved before tags existed, or typed in by hand: derive infers them. */
  tags?: ItemTag[];
}

export interface CannonFormDef {
  id: 'ballista' | 'flame' | 'protector';
  name: string;
  summary: string;
  desc: string;
  /** Feet a hit pushes the target (Force Ballista 5). */
  push?: number;
  rolls: RollDef[];
}

export interface CannonDef {
  name: string;
  ac: number;
  hpPerLevel: number;
  durationSec: number;
  rangeFt: number;
  moveFt: number;
  /** Resource id tracking the free build per long rest. */
  freeResource: string;
  /** Tool ids that can build it (TCoE p.18: smith's or woodcarver's tools). */
  tools: string[];
  forms: CannonFormDef[];
}

export interface ToolDef { id: string; name: string; ability: Ability; expertise: boolean; note?: string }
/** A special check: total = ability modifier + `bonus` (the bonus replaces proficiency, e.g. Artificer's Lore). */
export interface ExtraCheckDef { label: string; ability: Ability; bonus: number; note: string }
export interface FeatureDef { name: string; source: string; desc: string }

export interface CharacterDef {
  id: string;
  name: string;
  /** First name used in prompts. */
  short: string;
  epithet?: string;
  campaign: string;
  /** Accent colour for each skin. */
  accent: { dark: string; light: string; ink: string };
  portrait?: { src: string; alt: string };
  banner?: { src: string; alt: string };
  race: string;
  size: 'Small' | 'Medium';
  className: string;
  subclass: string;
  background: string;
  alignment: string;
  level: number;
  scores: Record<Ability, number>;
  saveProf: Ability[];
  /** Flat bonus to every saving throw (Cloak of Protection). */
  saveBonus: number;
  /** Inventory item that grants the save bonus (an attuned Cloak of Protection): no item, or not attuned, no bonus. */
  saveBonusItem?: string;
  saveNotes: string[];
  /** rank 0 untrained, 1 proficient, 2 expertise. Ability comes from SKILLS. */
  skills: Record<string, 0 | 1 | 2>;
  tools: ToolDef[];
  extraChecks: ExtraCheckDef[];
  jackOfAllTrades: boolean;
  hpMax: number;
  hitDie: number;
  /** Worn armor. Without its inventory item the character is unarmored (10 + DEX). */
  armor: { name: string; base: number; dexCap: number | null; bonus: number; inventoryId?: string };
  /** AC from items; with `inventoryId` the bonus needs that item in the satchel and, if tagged so, attuned. */
  acItems: { label: string; value: number; inventoryId?: string }[];
  /** Attacks per Attack action (Extra Attack: 2). Default 1. */
  attacksPerAction?: number;
  /** Damage you resist, are immune to, or vulnerable to, always (racial or class). */
  resistances?: string[];
  immunities?: string[];
  vulnerabilities?: string[];
  /** Conditions you can't be given (a construct's poison immunity, a Heroism-like feature always on). */
  conditionImmunities?: Condition[];
  /** Situational save advantages (Gnome Cunning vs magic, Fey Ancestry vs charmed). */
  saveAdvantages?: { vs: 'magic' | Condition; abilities?: Ability[]; source: string }[];
  /** Fey Ancestry: magic can't put you to sleep. */
  immuneToMagicalSleep?: boolean;
  speed: number;
  senses: string;
  languages: string;
  spellcasting: {
    ability: Ability;
    /** 'none' for a character without spells (a fighter, a rogue). */
    kind: 'prepared' | 'known' | 'none';
    /** Slots per spell level, index 0 = 1st level. */
    slots: number[];
    /** Prepared-spell limit (prepared casters). */
    preparedMax?: number;
    /** Artificer: a focus must be in hand to cast. */
    focusRequired: boolean;
    /** Besides items tagged 'focus': what else serves as a focus (a bard's instrument; an artificer's tools or infused items). */
    focusFrom?: ('instrument' | 'tool' | 'infused')[];
    focusNote: string;
    /** Ritual casting: true for prepared or known ritual spells, 'book' to cast any ritual in the spellbook unprepared (a wizard). */
    ritual: boolean | 'book';
  };
  spells: SpellDef[];
  /** Starting prepared list for prepared casters. */
  defaultPrepared: string[];
  resources: ResourceDef[];
  attacks: AttackDef[];
  handItems: HandItemDef[];
  startHands: { left: string | null; right: string | null };
  inventory: InventoryItem[];
  cannon?: CannonDef;
  /** Flash of Genius: resource id and bonus. */
  flashOfGenius?: { resource: string; bonus: number; rangeFt: number };
  /** Arcane Firearm: hand item and extra die. */
  arcaneFirearm?: { item: string; die: string };
  /** Magical Tinkering: maximum objects. */
  magicalTinkering?: { max: number };
  /** Song of Rest die the character grants (bard). */
  songOfRest?: string;
  /** Mantle of Inspiration temporary hit points per creature. */
  mantle?: { resource: string; temp: number; targets: number };
  features: FeatureDef[];
  proficiencies: { label: string; text: string }[];
  personality?: { traits: string; ideal: string; bond: string; flaw: string };
  backstory?: string;
  tips: { title: string; body: string }[];
  turnHints: { bonus: string; action: string; move: string };
  houseRules: {
    /** A separate free item draw and free item stow each turn, besides the object interaction. */
    freeDrawStow: boolean;
    /** Sanity track starting at 5 + WIS modifier; the DM restores it. */
    sanity: boolean;
  };
  /** Conditions this character can't have (none for PCs; kept for companions). */
  immune?: Condition[];
}
