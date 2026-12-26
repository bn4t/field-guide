import { formatDuration } from '../../../engine/core';
import { CharacterDef } from '../../../engine/defs';
import { Action, GameEvent, RefusalCode, apply } from '../../../engine/engine';
import { CharacterState } from '../../../engine/state';

/** What the engine would do with an action, without applying it. */
export interface Probe {
  ok: boolean;
  error: string | null;
  code: RefusalCode | null;
  /**
   * Every blocker found, first one first: after a refusal the probe pretends that blocker is solved
   * (your turn, the action back, a slot left) and asks again, so the player sees all of them at once.
   */
  blockers: string[];
  /** The state after the action (the unchanged state when refused). */
  state: CharacterState;
  events: GameEvent[];
  notice: string | null;
}

// A long skip can end several timers. Show the first consequence first, relative to now.
export function timeChanges(result: Probe, now: number): { text: string; tone?: GameEvent['tone'] }[] {
  if (!result.ok) return [];
  return result.events.filter(e => e.kind !== 'time' && e.kind !== 'rest')
    .sort((a, b) => a.at - b.at)
    .map(e => ({ text: (e.at > now ? 'In ' + formatDuration(e.at - now) + ' · ' : '') + (e.preview ?? e.text), tone: e.tone }));
}

/** A pretend fix for a refusal, so the next blocker (if any) shows up. Null when it can't be pretended away. */
function relax(def: CharacterDef, s: CharacterState, code: RefusalCode): CharacterState | null {
  const c = s.combat;
  switch (code) {
    case 'not-your-turn': return c ? { ...s, combat: { ...c, turn: true } } : null;
    case 'used:action': return c ? { ...s, combat: { ...c, action: false, attacks: 0 } } : null;
    case 'used:bonus': return c ? { ...s, combat: { ...c, bonus: false } } : null;
    case 'used:reaction': return c ? { ...s, combat: { ...c, reaction: false } } : null;
    case 'used:object': return c ? { ...s, combat: { ...c, object: false, draw: false, stow: false } } : null;
    case 'no-slot': return { ...s, slots: [...def.spellcasting.slots] };
    case 'no-resource': return { ...s, resources: Object.fromEntries(def.resources.map(r => [r.id, r.max])) };
    default: return null;
  }
}

/**
 * Ask the engine whether an action works right now and what it would change.
 * `apply` is pure (it works on a clone), so the board can ask freely: the
 * engine stays the only place that decides the rules.
 */
export function probe(def: CharacterDef, s: CharacterState, action: Action): Probe {
  const r = apply(def, s, action);
  const blockers: string[] = [];
  if (!r.ok) {
    blockers.push(r.error ?? 'Not possible right now.');
    let cur = s, code = r.code;
    for (let i = 0; i < 3 && code; i++) {
      const next = relax(def, cur, code);
      if (!next) break;
      const again = apply(def, next, action);
      if (again.ok || !again.error || blockers.includes(again.error)) break;
      blockers.push(again.error);
      cur = next;
      code = again.code;
    }
  }
  return { ok: r.ok, error: r.error ?? null, code: r.code ?? null, blockers, state: r.state, events: r.events, notice: r.notice ?? null };
}
