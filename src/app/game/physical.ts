import { RollResult, isD20Spec, parseSpec, physicalTotal, scorePhysical } from '../../engine/dice';
import type { RollRequest } from './game';

interface Entry {
  result: RollResult | null;
  hint: string;
  error?: string;
}

/** Keep the live preview and the committed roll on exactly the same scoring path. */
export function readPhysical(req: RollRequest, input: string): Entry {
  const text = input.trim();
  const double = isD20Spec(req.spec) && req.mode && req.mode !== 'normal';
  const terms = parseSpec(req.spec)?.terms.map((term, i) => ({
    count: double && !i ? 2 : term.count * (req.crit ? 2 : 1),
    sides: term.sides,
  })) ?? [];
  const order = terms.map(t => t.count + 'd' + t.sides).join(' then ');
  const hint = order + (req.requireFaces ? '' : ' or =total');
  const bad = (error: string): Entry => ({ hint, result: null, error });
  if (!text) return { hint, result: null };
  if (text.startsWith('=')) {
    if (req.requireFaces) return bad('Enter the faces · ' + order);
    const total = Number(text.slice(1));
    if (!/^=\s*[+-]?\d+$/.test(text) || !Number.isSafeInteger(total)) return bad('Use = followed by a whole number');
    const result = physicalTotal(req.spec, total);
    return { result: result && { ...result, mode: req.mode ?? 'normal', crit: !!req.crit }, hint };
  }
  if (!/^\d+(?:[\s,]+\d+)*,?$/.test(text)) return bad('Separate faces with spaces or commas');
  const faces = text.split(/[\s,]+/).filter(Boolean).map(Number);
  const sides = terms.flatMap(term => Array<number>(term.count).fill(term.sides));
  if (faces.length > sides.length) return bad('Too many faces · ' + order);
  const i = faces.findIndex((f, i) => f < 1 || f > sides[i]);
  if (i !== -1) return bad(`Die ${i + 1} must be 1–${sides[i]}`);
  if (faces.length < sides.length) return { hint: `${faces.length} of ${sides.length} faces · ${order}`, result: null };
  return { result: scorePhysical(req.spec, faces, req), hint };
}
