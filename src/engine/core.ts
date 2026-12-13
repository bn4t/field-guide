/**
 * Core vocabulary of the rules engine: abilities, conditions, time.
 * Pure TypeScript — no Angular, no DOM — so it can run in tests, the
 * renderer, or the Electron main process alike.
 *
 * Rules edition: D&D 5e 2014 (PHB 2014, Tasha's, Xanathar's).
 */

export type Ability = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';

export const ABILITIES: readonly { id: Ability; name: string; short: string; hint: string }[] = [
  { id: 'str', name: 'Strength', short: 'STR', hint: 'Lift, push & climb' },
  { id: 'dex', name: 'Dexterity', short: 'DEX', hint: 'Balance, sneak & react' },
  { id: 'con', name: 'Constitution', short: 'CON', hint: 'Endure strain & fatigue' },
  { id: 'int', name: 'Intelligence', short: 'INT', hint: 'Recall, reason & investigate' },
  { id: 'wis', name: 'Wisdom', short: 'WIS', hint: 'Notice things & read people' },
  { id: 'cha', name: 'Charisma', short: 'CHA', hint: 'Persuade, bluff & perform' },
];

export const SKILLS: readonly { name: string; ability: Ability }[] = [
  { name: 'Acrobatics', ability: 'dex' },
  { name: 'Animal Handling', ability: 'wis' },
  { name: 'Arcana', ability: 'int' },
  { name: 'Athletics', ability: 'str' },
  { name: 'Deception', ability: 'cha' },
  { name: 'History', ability: 'int' },
  { name: 'Insight', ability: 'wis' },
  { name: 'Intimidation', ability: 'cha' },
  { name: 'Investigation', ability: 'int' },
  { name: 'Medicine', ability: 'wis' },
  { name: 'Nature', ability: 'int' },
  { name: 'Perception', ability: 'wis' },
  { name: 'Performance', ability: 'cha' },
  { name: 'Persuasion', ability: 'cha' },
  { name: 'Religion', ability: 'int' },
  { name: 'Sleight of Hand', ability: 'dex' },
  { name: 'Stealth', ability: 'dex' },
  { name: 'Survival', ability: 'wis' },
];

export type Condition =
  | 'blinded' | 'charmed' | 'deafened' | 'frightened' | 'grappled' | 'incapacitated' | 'invisible'
  | 'paralyzed' | 'petrified' | 'poisoned' | 'prone' | 'restrained' | 'stunned' | 'unconscious';

/** PHB appendix A, paraphrased to what matters for this character at the table. */
export const CONDITIONS: readonly { id: Condition; name: string; summary: string }[] = [
  { id: 'blinded', name: 'Blinded', summary: 'You fail checks that need sight. Your attacks have disadvantage; attacks against you have advantage.' },
  { id: 'charmed', name: 'Charmed', summary: 'You can’t attack the charmer or target it with harmful effects. It has advantage on social checks with you.' },
  { id: 'deafened', name: 'Deafened', summary: 'You can’t hear and automatically fail checks that need hearing.' },
  { id: 'frightened', name: 'Frightened', summary: 'Disadvantage on checks and attacks while the source is in sight. You can’t willingly move closer to it.' },
  { id: 'grappled', name: 'Grappled', summary: 'Your speed is 0. Ends if the grappler is incapacitated or you’re moved out of its reach.' },
  { id: 'incapacitated', name: 'Incapacitated', summary: 'You can’t take actions or reactions. Concentration ends.' },
  { id: 'invisible', name: 'Invisible', summary: 'You can’t be seen without magic. Your attacks have advantage; attacks against you have disadvantage.' },
  { id: 'paralyzed', name: 'Paralyzed', summary: 'Incapacitated, can’t move or speak. Fail STR and DEX saves. Attacks have advantage; hits within 5 ft are critical.' },
  { id: 'petrified', name: 'Petrified', summary: 'Turned to stone: incapacitated, resistance to all damage, fail STR and DEX saves.' },
  { id: 'poisoned', name: 'Poisoned', summary: 'Disadvantage on attack rolls and ability checks.' },
  { id: 'prone', name: 'Prone', summary: 'Crawl or spend half your speed to stand. Your attacks have disadvantage. Melee attacks within 5 ft against you have advantage, ranged attacks disadvantage.' },
  { id: 'restrained', name: 'Restrained', summary: 'Speed 0. Your attacks and DEX saves have disadvantage; attacks against you have advantage.' },
  { id: 'stunned', name: 'Stunned', summary: 'Incapacitated, can’t move, can speak only falteringly. Fail STR and DEX saves. Attacks against you have advantage.' },
  { id: 'unconscious', name: 'Unconscious', summary: 'Incapacitated, can’t move or speak, unaware. Drop what you hold and fall prone. Fail STR and DEX saves. Hits within 5 ft are critical.' },
];

/** Conditions that include the incapacitated condition (PHB appendix A). */
export const INCAPACITATING: readonly Condition[] = ['incapacitated', 'paralyzed', 'petrified', 'stunned', 'unconscious'];
/** Conditions that set speed to 0 or prevent movement. */
export const IMMOBILISING: readonly Condition[] = ['grappled', 'paralyzed', 'petrified', 'restrained', 'stunned', 'unconscious'];

/** 2014 exhaustion levels (PHB p. 291). */
export const EXHAUSTION: readonly string[] = [
  'None',
  'Disadvantage on ability checks',
  'Speed halved',
  'Disadvantage on attack rolls and saving throws',
  'Hit point maximum halved',
  'Speed reduced to 0',
  'Death',
];

export const mod = (score: number): number => Math.floor((score - 10) / 2);
/** Proficiency bonus by total character level (PHB p. 15). */
export const proficiency = (level: number): number => Math.ceil(level / 4) + 1;
/** Display form with a real minus sign. */
export const signed = (n: number): string => (n >= 0 ? '+' : '−') + Math.abs(n);
/** ASCII form for dice specs: "+3" / "-1". */
export const bonus = (n: number): string => (n >= 0 ? `+${n}` : `${n}`);
export const ordinal = (n: number): string => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

// ── Time ────────────────────────────────────────────────────────────
// Game time is an integer number of seconds since the start of the
// campaign clock (Day 1, 00:00). One combat round is six seconds.

export const ROUND = 6;
export const MINUTE = 60;
export const HOUR = 3600;
export const DAY = 86400;
/** New characters start on Day 1 at 08:00. */
export const CLOCK_START = 8 * HOUR;

export function clockParts(t: number): { day: number; hour: number; minute: number; second: number } {
  const s = Math.max(0, Math.floor(t));
  return { day: Math.floor(s / DAY) + 1, hour: Math.floor((s % DAY) / HOUR), minute: Math.floor((s % HOUR) / MINUTE), second: s % MINUTE };
}

/** "Day 3 · 14:05" */
export function formatClock(t: number): string {
  const p = clockParts(t);
  return `Day ${p.day} · ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

/** "14:05" */
export function formatTimeOfDay(t: number): string {
  const p = clockParts(t);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

/** Human duration: "1 round", "4 rounds", "1 min", "9 min 30 s", "1 h", "1 h 20 min", "2 days". */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s === 0) return '0 s';
  if (s < MINUTE) {
    if (s % ROUND === 0) { const r = s / ROUND; return `${r} round${r === 1 ? '' : 's'}`; }
    return `${s} s`;
  }
  if (s < HOUR) {
    const m = Math.floor(s / MINUTE), rest = s % MINUTE;
    return rest ? `${m} min ${rest} s` : `${m} min`;
  }
  if (s < DAY) {
    const h = Math.floor(s / HOUR), m = Math.floor((s % HOUR) / MINUTE);
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const d = Math.floor(s / DAY), h = Math.floor((s % DAY) / HOUR);
  return h ? `${d} day${d === 1 ? '' : 's'} ${h} h` : `${d} day${d === 1 ? '' : 's'}`;
}

/** Remaining time phrased for a combat tracker: rounds below a minute, else minutes/hours. */
export function formatRemaining(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  if (s <= 10 * ROUND) { const r = Math.ceil(s / ROUND); return `${r} round${r === 1 ? '' : 's'}`; }
  return formatDuration(s);
}

/**
 * Parse durations like "6s", "1 round", "10 rounds", "1 min", "10m", "1h", "1 h 30 min", "8 hours", "2d".
 * Returns seconds, or null when nothing parses.
 */
export function parseDuration(text: string): number | null {
  const re = /(\d+(?:\.\d+)?)\s*(rounds?|rnds?|r|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)\b/gi;
  let total = 0, matched = false;
  for (const m of text.matchAll(re)) {
    matched = true;
    const n = Number(m[1]);
    const u = m[2].toLowerCase();
    if (u.startsWith('r')) total += n * ROUND;
    else if (u.startsWith('s')) total += n;
    else if (u.startsWith('m')) total += n * MINUTE;
    else if (u.startsWith('h')) total += n * HOUR;
    else total += n * DAY;
  }
  return matched && Number.isFinite(total) && total > 0 ? Math.round(total) : null;
}
