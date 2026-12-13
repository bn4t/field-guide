/**
 * Rules conformance: dice (PHB p.6–7, p.173 advantage/disadvantage, p.196 critical hits).
 */
import { average, combineModes, isD20Spec, parseSpec, roll, scorePhysical } from '../dice';
import { faces } from '../testing/helpers';

const d20 = (...f: number[]) => faces(...f.map(face => ({ sides: 20, face })));

describe('dice notation (PHB p.6)', () => {
  it('“d20+7” is one d20 plus 7', () => {
    expect(parseSpec('d20+7')).toEqual({ terms: [{ count: 1, sides: 20, sign: 1 }], modifier: 7 });
  });

  it('“2d10+1d8” is two d10s and one d8', () => {
    expect(parseSpec('2d10+1d8')!.terms).toEqual([{ count: 2, sides: 10, sign: 1 }, { count: 1, sides: 8, sign: 1 }]);
  });

  it('“1d4-1” subtracts a modifier', () => expect(parseSpec('1d4-1')!.modifier).toBe(-1));

  it('a typographic minus and spaces are accepted', () => expect(parseSpec('1d8 − 1')!.modifier).toBe(-1));

  it.each(['', 'abc', '2d', 'd', '1d1', '0d6', '2d6+', '1d6*2'])('“%s” isn’t a dice spec', spec => {
    expect(parseSpec(spec)).toBeNull();
  });

  it('average of 2d6+3 is 10; of 1d8 is 4.5', () => {
    expect(average('2d6+3')).toBe(10);
    expect(average('1d8')).toBe(4.5);
  });

  it('a single leading d20 marks an attack, check or save', () => {
    expect(isD20Spec('d20+5')).toBe(true);
    expect(isD20Spec('2d20')).toBe(false);
    expect(isD20Spec('2d6+3')).toBe(false);
  });
});

describe('rolling', () => {
  it('a roll totals the faces plus the modifier', () => {
    const r = roll('2d6+3', { rng: faces({ sides: 6, face: 2 }, { sides: 6, face: 5 }) })!;
    expect(r.total).toBe(10);
  });

  it('subtracted dice count negatively', () => {
    const r = roll('1d8-1d4', { rng: faces({ sides: 8, face: 6 }, { sides: 4, face: 2 }) })!;
    expect(r.total).toBe(4);
  });

  it('PHB p.173: advantage rolls two d20s and keeps the higher', () => {
    const r = roll('d20+7', { mode: 'advantage', rng: d20(5, 12) })!;
    expect(r.dice[0].rolls).toEqual([5, 12]);
    expect(r.d20).toBe(12);
    expect(r.total).toBe(19);
  });

  it('PHB p.173: disadvantage rolls two d20s and keeps the lower', () => {
    const r = roll('d20+7', { mode: 'disadvantage', rng: d20(5, 12) })!;
    expect(r.d20).toBe(5);
    expect(r.total).toBe(12);
  });

  it('PHB p.173: a natural 20 on the kept die counts with advantage', () => {
    const r = roll('d20+2', { mode: 'advantage', rng: d20(3, 20) })!;
    expect(r.nat20).toBe(true);
  });

  it('PHB p.173: with disadvantage a 20 on the discarded die is not a natural 20', () => {
    const r = roll('d20+2', { mode: 'disadvantage', rng: d20(20, 1) })!;
    expect(r.nat20).toBe(false);
    expect(r.nat1).toBe(true);
  });

  it('PHB p.173: advantage applies only to d20 rolls — not to damage dice', () => {
    const r = roll('2d6', { mode: 'advantage', rng: faces({ sides: 6, face: 1 }, { sides: 6, face: 1 }) })!;
    expect(r.mode).toBe('normal');
    expect(r.dice[0].rolls).toHaveLength(2);
    expect(r.total).toBe(2);
  });

  it('PHB p.196: a critical hit doubles the damage dice, not the modifier (1d8+2 → 2d8+2)', () => {
    const r = roll('1d8+2', { crit: true, rng: faces({ sides: 8, face: 3 }, { sides: 8, face: 5 }) })!;
    expect(r.dice[0].rolls).toEqual([3, 5]);
    expect(r.total).toBe(10);
  });

  it('PHB p.196: every damage die is doubled on a crit, including extra dice (2d10+1d8 → 4d10+2d8)', () => {
    const r = roll('2d10+1d8', { crit: true, rng: () => 0 })!;
    expect(r.dice.map(d => d.rolls.length)).toEqual([4, 2]);
  });

  it('PHB p.173: advantage and disadvantage together cancel to a normal roll', () => {
    expect(combineModes(true, true)).toBe('normal');
    expect(combineModes(true, false)).toBe('advantage');
    expect(combineModes(false, true)).toBe('disadvantage');
    expect(combineModes(false, false)).toBe('normal');
  });
});

describe('physical dice entry', () => {
  it('scores a physical roll: d20 showing 15 with +7 → 22', () => {
    expect(scorePhysical('d20+7', [15])!.total).toBe(22);
  });

  it('a face outside the die is rejected (21 on a d20, 0 on a d6)', () => {
    expect(scorePhysical('d20+7', [21])).toBeNull();
    expect(scorePhysical('2d6', [0, 3])).toBeNull();
  });

  it('the number of faces must match the dice', () => {
    expect(scorePhysical('2d6+3', [1, 2, 3])).toBeNull();
    expect(scorePhysical('2d6+3', [4])).toBeNull();
  });

  it('PHB p.173: physical advantage takes both d20s and keeps the higher', () => {
    expect(scorePhysical('d20+7', [5, 12], { mode: 'advantage' })!.total).toBe(19);
    expect(scorePhysical('d20+7', [5, 12], { mode: 'disadvantage' })!.total).toBe(12);
  });

  it('PHB p.196: a physical critical needs twice the damage dice', () => {
    expect(scorePhysical('1d8+2', [3, 5], { crit: true })!.total).toBe(10);
    expect(scorePhysical('1d8+2', [3], { crit: true })).toBeNull();
  });

  it('non-integer faces are rejected', () => {
    expect(scorePhysical('1d6', [2.5])).toBeNull();
  });
});
