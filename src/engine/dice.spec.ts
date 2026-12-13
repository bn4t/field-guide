import { average, combineModes, countFaces, isD20Spec, parseSpec, physicalTotal, roll, scorePhysical } from './dice';
import { faces, seeded } from './testing/helpers';

describe('dice: parsing', () => {
  it('parses single dice, counts, modifiers and mixed terms', () => {
    expect(parseSpec('d20+7')).toEqual({ terms: [{ count: 1, sides: 20, sign: 1 }], modifier: 7 });
    expect(parseSpec('2d10+1d8')).toEqual({ terms: [{ count: 2, sides: 10, sign: 1 }, { count: 1, sides: 8, sign: 1 }], modifier: 0 });
    expect(parseSpec('1d4-1')).toEqual({ terms: [{ count: 1, sides: 4, sign: 1 }], modifier: -1 });
    expect(parseSpec(' 3 d 8 ')).toEqual({ terms: [{ count: 3, sides: 8, sign: 1 }], modifier: 0 });
    expect(parseSpec('d20−1')!.modifier).toBe(-1); // typographic minus
    expect(parseSpec('5')).toEqual({ terms: [], modifier: 5 });
  });
  it('rejects nonsense and absurd sizes', () => {
    for (const bad of ['', 'd', '2d', 'dx', 'd20++1', '1d1', '101d6', '1d1001', 'abc', '2d6*2']) expect(parseSpec(bad)).toBeNull();
    expect(roll('nope')).toBeNull();
  });
  it('knows a leading single d20', () => {
    expect(isD20Spec('d20+7')).toBe(true);
    expect(isD20Spec('1d20')).toBe(true);
    expect(isD20Spec('2d20')).toBe(false);
    expect(isD20Spec('2d6+1d20')).toBe(false);
  });
  it('averages', () => {
    expect(average('2d6+3')).toBe(10);
    expect(average('1d8')).toBe(4.5);
  });
});

describe('dice: rolling', () => {
  it('stays within bounds over many rolls', () => {
    const rng = seeded(3);
    for (let i = 0; i < 2000; i++) {
      const r = roll('2d6+1', { rng })!;
      expect(r.total).toBeGreaterThanOrEqual(3);
      expect(r.total).toBeLessThanOrEqual(13);
    }
  });
  it('covers every face of a d20 eventually', () => {
    const rng = seeded(11), seen = new Set<number>();
    for (let i = 0; i < 1000; i++) seen.add(roll('d20', { rng })!.d20!);
    expect(seen.size).toBe(20);
  });
  it('keeps the higher d20 on advantage and the lower on disadvantage', () => {
    const adv = roll('d20+5', { mode: 'advantage', rng: faces({ sides: 20, face: 4 }, { sides: 20, face: 17 }) })!;
    expect(adv.dice[0].rolls).toEqual([4, 17]);
    expect(adv.d20).toBe(17);
    expect(adv.total).toBe(22);
    expect(adv.detail).toBe('d20[4,17→17] + 5');
    const dis = roll('d20+5', { mode: 'disadvantage', rng: faces({ sides: 20, face: 4 }, { sides: 20, face: 17 }) })!;
    expect(dis.d20).toBe(4);
    expect(dis.total).toBe(9);
  });
  it('ignores advantage on damage rolls', () => {
    const r = roll('2d6', { mode: 'advantage', rng: seeded(1) })!;
    expect(r.mode).toBe('normal');
    expect(r.dice[0].rolls).toHaveLength(2);
  });
  it('flags natural 20 and natural 1', () => {
    expect(roll('d20+3', { rng: faces({ sides: 20, face: 20 }) })!.nat20).toBe(true);
    expect(roll('d20+3', { rng: faces({ sides: 20, face: 1 }) })!.nat1).toBe(true);
  });
  it('doubles dice but not modifiers on a critical hit', () => {
    const r = roll('1d8+2', { crit: true, rng: faces({ sides: 8, face: 3 }, { sides: 8, face: 5 }) })!;
    expect(r.dice[0].rolls).toEqual([3, 5]);
    expect(r.total).toBe(10);
  });
  it('subtracts negative dice terms', () => {
    const r = roll('1d6-1d4', { rng: faces({ sides: 6, face: 6 }, { sides: 4, face: 2 }) })!;
    expect(r.total).toBe(4);
  });
  it('combines advantage and disadvantage into a normal roll', () => {
    expect(combineModes(true, true)).toBe('normal');
    expect(combineModes(true, false)).toBe('advantage');
    expect(combineModes(false, true)).toBe('disadvantage');
    expect(combineModes(false, false)).toBe('normal');
  });
});

describe('dice: physical entry', () => {
  it('scores entered faces in spec order', () => {
    const r = scorePhysical('2d10+1d8', [7, 3, 6])!;
    expect(r.total).toBe(16);
    expect(r.physical).toBe(true);
  });
  it('takes both d20s for advantage', () => {
    const r = scorePhysical('d20+7', [12, 18], { mode: 'advantage' })!;
    expect(r.d20).toBe(18);
    expect(r.total).toBe(25);
  });
  it('rejects faces that do not fit', () => {
    expect(scorePhysical('d20', [21])).toBeNull();
    expect(scorePhysical('2d6', [3])).toBeNull();
    expect(scorePhysical('2d6', [3, 4, 5])).toBeNull();
    expect(scorePhysical('d8', [0])).toBeNull();
  });
  it('accepts a pre-added physical total with an optional natural d20', () => {
    const r = physicalTotal('d20+7', 23, 16)!;
    expect(r.total).toBe(23);
    expect(r.d20).toBe(16);
    expect(physicalTotal('d20+7', 27, 20)!.nat20).toBe(true);
  });
});

describe('dice: statistics', () => {
  it('counts every face including the discarded d20', () => {
    const r = roll('d20+1', { mode: 'advantage', rng: faces({ sides: 20, face: 2 }, { sides: 20, face: 9 }) })!;
    const c = countFaces({}, r);
    expect(c['20'][1]).toBe(1);
    expect(c['20'][8]).toBe(1);
    expect(c['20'].reduce((a, b) => a + b, 0)).toBe(2);
  });
  it('does not mutate the previous counts', () => {
    const before = { '6': [0, 0, 0, 0, 0, 0] };
    countFaces(before, roll('1d6', { rng: seeded(2) })!);
    expect(before['6']).toEqual([0, 0, 0, 0, 0, 0]);
  });
});
