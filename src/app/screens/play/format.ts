import { CONDITIONS, Condition, ROUND, formatDuration, formatRemaining } from '../../../engine/core';
import { CharacterDef, ResourceDef, UseTime } from '../../../engine/defs';
import { ActiveCondition, CharacterState, EffectMods } from '../../../engine/state';
import { sg } from '../../ui/ui';

/** Dice spec for a d20 roll with a bonus ("1d20+7", ASCII for the dice parser). */
export const d20Spec = (bonus: number): string => `1d20${bonus >= 0 ? '+' : ''}${bonus}`;
/** Display form of a d20 roll ("d20+7" with a real minus). */
export const d20Text = (bonus: number): string => `d20${sg(bonus)}`;

export const conditionName = (id: Condition | string): string => CONDITIONS.find(c => c.id === id)?.name ?? id;

/** Time left until a game time, phrased for the table ("3 rounds", "52 min"). */
export const left = (endsAt: number, now: number): string => formatRemaining(Math.max(0, endsAt - now));

/** Elapsed combat time at the start of a round, as m:ss. */
export function combatClock(round: number): string {
  const secs = Math.max(0, round - 1) * ROUND;
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
}

export function useTimeTag(t: UseTime, seconds?: number): string {
  switch (t) {
    case 'action': return 'Action';
    case 'bonus': return 'Bonus action';
    case 'reaction': return 'Reaction';
    case 'free': return 'Free';
    case 'minute': return formatDuration(seconds ?? 60);
  }
}

export function rechargeText(r: ResourceDef): string {
  return r.recharge === 'short' ? 'short rest' : r.recharge === 'long' ? 'long rest' : 'consumable';
}

/** "Bonus action: an ally …" → "an ally …" (the tag already says the timing). */
export function stripTiming(note: string): string {
  return note.replace(/^(?:Bonus action|Action|Reaction|After \d+ \w+ of performing)\s*:\s*/i, '');
}

/** One line about what is going on right now: concentration, readied, conditions. */
export function situation(def: CharacterDef, s: CharacterState): string {
  const now = s.clock.now;
  const parts: string[] = [];
  if (s.conc) parts.push(s.conc.readied ? `Holding a readied ${s.conc.spell}` : `${s.conc.spell} ${s.conc.endsAt === null ? 'running' : left(s.conc.endsAt, now) + ' left'}`);
  if (s.readied && !s.conc?.readied) parts.push(`Readied: ${s.readied.response}`);
  for (const e of s.effects) {
    if (e.tag === 'shield') parts.push(`${e.name} up`);
    else if (e.tag === 'dodge') parts.push('Dodging');
  }
  for (const c of s.conditions) {
    if (c.id === 'unconscious' && c.source === 'dying') continue;
    parts.push(c.endsAt === null ? (c.until ? `${conditionName(c.id)} until ${c.until.boundary} of next turn` : conditionName(c.id)) : `${conditionName(c.id)} ${left(c.endsAt, now)}`);
  }
  for (const d of s.conditionSaves) parts.push(`${d.ability.toUpperCase()} save due vs ${conditionName(d.condition).toLowerCase()}`);
  if (s.cover) parts.push(s.cover === 'half' ? 'Half cover' : 'Three-quarters cover');
  if (s.exhaustion > 0) parts.push(`Exhaustion ${s.exhaustion}`);
  if (s.hidden) parts.push('Hidden');
  if (s.grappling) parts.push(`Grappling ${s.grappling.target}${s.grappling.dragging ? ' (dragging)' : ''}`);
  if (s.cannon && def.cannon) parts.push(`${def.cannon.name} ${s.cannon.hp} HP${s.cannon.inRange ? '' : ', out of range'}`);
  if (s.temp > 0) parts.push(`${s.temp} temp HP`);
  return parts.join(' · ');
}

/** Effects started by a resource use carry its name as a prefix: "Bardic Inspiration d8: Sable". */
export function holderOf(effectName: string, prefix: string): string {
  return effectName.startsWith(prefix + ': ') ? effectName.slice(prefix.length + 2) : '';
}

const ROLL_WORDS: Record<string, string> = { attack: 'attacks', 'ranged-attack': 'ranged attacks', save: 'saves', check: 'checks', death: 'death saves', initiative: 'initiative' };

/** What an effect does, in a few words: "+2 AC · +1d4 to attacks and saves · speed ×2". */
export function modsText(m: EffectMods | undefined): string {
  if (!m) return '';
  const out: string[] = [];
  const list = (xs: readonly string[]) => xs.map(x => ROLL_WORDS[x] ?? x).join(' and ');
  if (m.ac) out.push(`${sg(m.ac)} AC`);
  for (const d of m.dice ?? []) out.push(`${/^[+-]/.test(d.add) ? d.add.replace('-', '−') : '+' + d.add} to ${list(d.on)}`);
  if (m.adv?.length) out.push(`advantage on ${list(m.adv)}`);
  if (m.dis?.length) out.push(`disadvantage on ${list(m.dis)}`);
  if (m.advSaves?.length) out.push(`advantage on ${m.advSaves.map(a => a.toUpperCase()).join('/')} saves`);
  if (m.disSaves?.length) out.push(`disadvantage on ${m.disSaves.map(a => a.toUpperCase()).join('/')} saves`);
  if (m.speed) {
    if (m.speed.set !== undefined) out.push(`speed ${m.speed.set} ft`);
    if (m.speed.add) out.push(`speed ${sg(m.speed.add)} ft`);
    if (m.speed.mult) out.push(m.speed.mult === 0.5 ? 'half speed' : `speed ×${m.speed.mult}`);
  }
  if (m.resist?.length) out.push(m.resist.includes('all') ? 'resists all damage' : `resists ${m.resist.join(', ')}`);
  if (m.immune?.length) out.push(`can’t be ${m.immune.map(c => conditionName(c).toLowerCase()).join(' or ')}`);
  if (m.silenced) out.push('can’t speak');
  return out.join(' · ');
}

/** How a condition ends besides its timer: "end of next turn · WIS 13 save". */
export function conditionEnds(c: ActiveCondition): string {
  const parts: string[] = [];
  if (c.until) parts.push(`${c.until.boundary === 'end' ? 'end' : 'start'} of ${c.until.turns > 1 ? 'turn after next' : 'next turn'}`);
  if (c.save) parts.push(`${c.save.ability.toUpperCase()} ${c.save.dc} save at ${c.save.when} of turn`);
  if (c.endsOn?.length) parts.push(`ends if you ${c.endsOn.map(x => x === 'damage' ? 'take damage' : x === 'attack' ? 'attack' : 'cast').join(' or ')}`);
  return parts.join(' · ');
}
