/** Test helpers: a seeded RNG and a tiny fluent driver over the engine. */
import { CharacterDef } from '../defs';
import { Action, Result, apply } from '../engine';
import { CharacterState, fresh } from '../state';
import { Rng } from '../dice';
import { nums } from '../derive';

/** Deterministic RNG (mulberry32). */
export function seeded(seed = 1): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** RNG that returns faces in order for dice of the given sides: faces(6, [3, 5]) → 3 then 5 on d6s. */
export function faces(...values: { sides: number; face: number }[]): Rng {
  const queue = [...values];
  return () => {
    const next = queue.shift();
    if (!next) return 0;
    return (next.face - 1 + 0.5) / next.sides;
  };
}

export class Sim {
  state: CharacterState;
  last!: Result;
  constructor(readonly def: CharacterDef, state?: CharacterState, public rng: Rng = seeded(7)) {
    this.state = state ?? fresh(def, nums(def).sanityMax);
  }
  /** Apply and expect success. */
  do(action: Action): Result {
    const r = apply(this.def, this.state, action, this.rng);
    this.last = r;
    if (!r.ok) throw new Error(`Refused ${action.type}: ${r.error}`);
    this.state = r.state;
    return r;
  }
  /** Apply and expect a refusal; returns the error message. */
  refuse(action: Action): string {
    const r = apply(this.def, this.state, action, this.rng);
    this.last = r;
    if (r.ok) throw new Error(`Expected ${action.type} to be refused`);
    expect(r.state).toBe(this.state);
    return r.error!;
  }
  get s(): CharacterState { return this.state; }
  /** Start combat and your first turn. */
  fight(): this { this.do({ type: 'startCombat' }); this.do({ type: 'startTurn' }); return this; }
  nextTurn(): this { this.do({ type: 'endTurn' }); this.do({ type: 'startTurn' }); return this; }
  texts(): string[] { return this.last.events.map(e => e.text); }
}
