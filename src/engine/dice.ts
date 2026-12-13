/**
 * Dice: parse specs like "d20+7", "2d10+1d8", "1d8-1", roll them with an
 * injectable random source, or score dice the player rolled physically.
 */

export type RollMode = 'normal' | 'advantage' | 'disadvantage';
export type Rng = () => number;

export interface DiceTerm { count: number; sides: number; sign: 1 | -1 }
export interface ParsedSpec { terms: DiceTerm[]; modifier: number }

export interface DieResult {
  sides: number;
  /** Every face rolled for this term, including the discarded d20 on advantage/disadvantage. */
  rolls: number[];
  /** The faces that count toward the total. */
  kept: number[];
  sign: 1 | -1;
}

export interface RollResult {
  spec: string;
  mode: RollMode;
  dice: DieResult[];
  modifier: number;
  total: number;
  /** Kept natural d20 when the spec starts with a single d20, else null. */
  d20: number | null;
  nat20: boolean;
  nat1: boolean;
  crit: boolean;
  physical: boolean;
  /** "d20[5,12→12] +7" — also used for dice statistics. */
  detail: string;
}

const MAX_DICE = 100;
const MAX_SIDES = 1000;

/** Parse a dice spec. Accepts "d20", "2d6+3", "2d10+1d8", "1d4-1", "+5". Returns null when invalid. */
export function parseSpec(spec: string): ParsedSpec | null {
  const clean = spec.replace(/\s+/g, '').replace(/−/g, '-').toLowerCase();
  if (!clean || !/^[+-]?(\d*d\d+|\d+)([+-](\d*d\d+|\d+))*$/.test(clean)) return null;
  const terms: DiceTerm[] = [];
  let modifier = 0;
  for (const m of clean.matchAll(/([+-]?)(\d*d\d+|\d+)/g)) {
    const sign: 1 | -1 = m[1] === '-' ? -1 : 1;
    const body = m[2];
    if (body.includes('d')) {
      const [c, s] = body.split('d');
      const count = c === '' ? 1 : Number(c);
      const sides = Number(s);
      if (!Number.isInteger(count) || count < 1 || count > MAX_DICE || !Number.isInteger(sides) || sides < 2 || sides > MAX_SIDES) return null;
      terms.push({ count, sides, sign });
    } else {
      if (body.length > 5) return null;
      modifier += sign * Number(body);
    }
  }
  if (terms.reduce((n, t) => n + t.count, 0) > MAX_DICE || Math.abs(modifier) > 10000) return null;
  return { terms, modifier };
}

export const defaultRng: Rng = () => {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } }).crypto;
  if (c?.getRandomValues) { const a = new Uint32Array(1); c.getRandomValues(a); return a[0] / 2 ** 32; }
  return Math.random();
};

const face = (sides: number, rng: Rng) => 1 + Math.min(sides - 1, Math.floor(rng() * sides));

/** True when the spec's first term is a single d20 (attack roll, check or save). */
export function isD20Spec(spec: string): boolean {
  const p = parseSpec(spec);
  return !!p && p.terms.length > 0 && p.terms[0].sides === 20 && p.terms[0].count === 1 && p.terms[0].sign === 1;
}

/**
 * Roll a spec. Advantage/disadvantage apply to a leading single d20 only.
 * `crit` doubles every die (not the modifier), PHB p. 196.
 */
export function roll(spec: string, opts: { mode?: RollMode; crit?: boolean; rng?: Rng } = {}): RollResult | null {
  const parsed = parseSpec(spec);
  if (!parsed) return null;
  const rng = opts.rng ?? defaultRng;
  const d20Lead = isD20Spec(spec);
  const mode: RollMode = d20Lead ? opts.mode ?? 'normal' : 'normal';
  const dice: DieResult[] = parsed.terms.map((t, i) => {
    const count = opts.crit ? t.count * 2 : t.count;
    if (i === 0 && d20Lead && mode !== 'normal') {
      const a = face(20, rng), b = face(20, rng);
      return { sides: 20, rolls: [a, b], kept: [mode === 'advantage' ? Math.max(a, b) : Math.min(a, b)], sign: t.sign };
    }
    const rolls = Array.from({ length: count }, () => face(t.sides, rng));
    return { sides: t.sides, rolls, kept: rolls, sign: t.sign };
  });
  return finish(spec, mode, dice, parsed.modifier, !!opts.crit, false);
}

/**
 * Score dice the player rolled at the table. `faces` lists every die in spec
 * order; for advantage/disadvantage give both d20 faces first.
 * Returns null when the faces don't fit the spec.
 */
export function scorePhysical(spec: string, faces: number[], opts: { mode?: RollMode; crit?: boolean } = {}): RollResult | null {
  const parsed = parseSpec(spec);
  if (!parsed) return null;
  const d20Lead = isD20Spec(spec);
  const mode: RollMode = d20Lead ? opts.mode ?? 'normal' : 'normal';
  const queue = [...faces];
  const dice: DieResult[] = [];
  for (const [i, t] of parsed.terms.entries()) {
    const count = (i === 0 && d20Lead && mode !== 'normal') ? 2 : opts.crit ? t.count * 2 : t.count;
    const rolls = queue.splice(0, count);
    if (rolls.length !== count || rolls.some(f => !Number.isInteger(f) || f < 1 || f > t.sides)) return null;
    const kept = (i === 0 && d20Lead && mode !== 'normal') ? [mode === 'advantage' ? Math.max(...rolls) : Math.min(...rolls)] : rolls;
    dice.push({ sides: t.sides, rolls, kept, sign: t.sign });
  }
  if (queue.length) return null;
  return finish(spec, mode, dice, parsed.modifier, !!opts.crit, true);
}

/** Total from a single physical total the player already added up (e.g. "I rolled 17 total"). */
export function physicalTotal(spec: string, total: number, natural?: number): RollResult | null {
  const parsed = parseSpec(spec);
  if (!parsed || !Number.isFinite(total)) return null;
  const d20Lead = isD20Spec(spec);
  const nat = d20Lead && natural !== undefined && Number.isInteger(natural) && natural >= 1 && natural <= 20 ? natural : null;
  return {
    spec, mode: 'normal', dice: [], modifier: parsed.modifier, total: Math.round(total), d20: nat,
    nat20: nat === 20, nat1: nat === 1, crit: false, physical: true,
    detail: `physical ${Math.round(total)}${nat !== null ? ` (natural ${nat})` : ''}`,
  };
}

function finish(spec: string, mode: RollMode, dice: DieResult[], modifier: number, crit: boolean, physical: boolean): RollResult {
  const total = dice.reduce((n, d) => n + d.sign * d.kept.reduce((a, b) => a + b, 0), 0) + modifier;
  const d20 = dice.length && dice[0].sides === 20 && dice[0].kept.length === 1 && isD20Spec(spec) ? dice[0].kept[0] : null;
  const parts = dice.map((d, i) => {
    const body = d.rolls.length !== d.kept.length ? `${d.rolls.join(',')}→${d.kept[0]}` : d.rolls.join(',');
    return `${i === 0 ? (d.sign < 0 ? '−' : '') : d.sign < 0 ? '− ' : '+ '}d${d.sides}[${body}]`;
  });
  if (modifier) parts.push(`${modifier < 0 ? '−' : '+'} ${Math.abs(modifier)}`);
  return {
    spec, mode, dice, modifier, total, d20,
    nat20: d20 === 20, nat1: d20 === 1, crit, physical,
    detail: parts.join(' ') || String(modifier),
  };
}

/** Mean of a spec, e.g. "2d6+3" → 10. */
export function average(spec: string): number | null {
  const p = parseSpec(spec);
  if (!p) return null;
  return p.terms.reduce((n, t) => n + t.sign * t.count * (t.sides + 1) / 2, 0) + p.modifier;
}

/** Combine both modes per PHB p. 173: any advantage and any disadvantage cancel to normal. */
export function combineModes(advantage: boolean, disadvantage: boolean): RollMode {
  if (advantage && !disadvantage) return 'advantage';
  if (disadvantage && !advantage) return 'disadvantage';
  return 'normal';
}

/** Add every individual face (including discarded d20s) to per-die counts. */
export function countFaces(counts: Record<string, number[]>, result: Pick<RollResult, 'dice'>): Record<string, number[]> {
  const next: Record<string, number[]> = Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, [...v]]));
  for (const d of result.dice) {
    const key = String(d.sides);
    next[key] ??= Array(d.sides).fill(0);
    for (const f of d.rolls) if (f >= 1 && f <= d.sides) next[key][f - 1]++;
  }
  return next;
}
