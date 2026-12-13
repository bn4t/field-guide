/** Small display helpers shared by the spellbook, checks, satchel and companion screens. */
import { ABILITIES, Ability, formatDuration, MINUTE, ordinal } from '../../../engine/core';
import { CharacterDef, UseTime } from '../../../engine/defs';
import { Action, apply } from '../../../engine/engine';
import { CharacterState } from '../../../engine/state';

/**
 * Dry-run an engine action against the current state: the refusal text, or null when it would apply.
 * The engine stays the only judge of the rules; screens use this to warn before a click.
 */
export function refusal(def: CharacterDef, s: CharacterState, a: Action): string | null {
  const r = apply(def, s, a);
  return r.ok ? null : r.error ?? 'That isn’t possible right now.';
}

export const levelName = (l: number): string => (l === 0 ? 'Cantrip' : `${ordinal(l)} level`);
export const groupName = (l: number): string => (l === 0 ? 'Cantrips' : `${ordinal(l)} level`);

export function timeLabel(t: UseTime, seconds?: number): string {
  switch (t) {
    case 'action': return 'Action';
    case 'bonus': return 'Bonus action';
    case 'reaction': return 'Reaction';
    case 'free': return 'Free';
    default: return formatDuration(seconds ?? MINUTE);
  }
}

export const abilityShort = (a: Ability): string => ABILITIES.find(x => x.id === a)?.short ?? a.toUpperCase();
export const abilityName = (a: Ability): string => ABILITIES.find(x => x.id === a)?.name ?? a;

/** "V, S, M (a bit of spiderweb)" → "V, S, M". */
export const shortComponents = (c: string): string => c.replace(/\s*\(.*\)\s*$/, '');
/** "Concentration, up to 1 hour" → "1 hour" (the concentration tag says the rest). */
export const shortDuration = (d: string): string => d.replace(/^Concentration,\s*up to\s*/i, '').replace(/^Instantaneous$/i, 'Instant');

/** Damage type named in a spell summary: "2d6 fire" → "fire". */
export const DAMAGE_TYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'] as const;

export const val = (e: Event): string => (e.target as HTMLInputElement | HTMLSelectElement).value;
export function intVal(e: Event): number | null {
  const n = Math.floor(Number(val(e)));
  return Number.isFinite(n) && val(e).trim() !== '' ? n : null;
}

export const cap = (t: string): string => (t ? t[0].toUpperCase() + t.slice(1) : t);
