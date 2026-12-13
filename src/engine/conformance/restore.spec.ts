/**
 * Conformance of saved-state validation: corrupt or out-of-range saves must
 * clamp to values the rules allow, never to impossible characters.
 */
import { ARTIFICER, BARD } from '../characters';
import { hpMax, isDead, nums } from '../derive';
import { fresh, restore } from '../state';

const raw = (patch: Record<string, unknown>) => ({ ...structuredClone(fresh(BARD, 6)), ...patch });

describe('restore()', () => {
  it('garbage yields a fresh character', () => {
    expect(restore(BARD, 'nonsense', 6)).toEqual(fresh(BARD, 6));
    expect(restore(BARD, null, 6)).toEqual(fresh(BARD, 6));
    expect(restore(BARD, { v: 2, hp: 1 }, 6)).toEqual(fresh(BARD, 6));
  });

  it('a valid save round-trips unchanged', () => {
    const s = fresh(ARTIFICER);
    expect(restore(ARTIFICER, structuredClone(s))).toEqual(s);
  });

  it('HP is clamped to 0…HP maximum', () => {
    expect(restore(BARD, raw({ hp: 999 }), 6).hp).toBe(38);
    expect(restore(BARD, raw({ hp: -4 }), 6).hp).toBe(0);
  });

  it('a non-numeric HP falls back to full', () => {
    expect(restore(BARD, raw({ hp: 'lots' }), 6).hp).toBe(38);
  });

  it('PHB p.291: at exhaustion 4 HP can’t exceed the halved maximum', () => {
    const s = restore(BARD, raw({ hp: 38, exhaustion: 4 }), 6);
    expect(s.hp).toBeLessThanOrEqual(hpMax(BARD, s));
  });

  it('spell slots are clamped to 0…class table maximum per level', () => {
    expect(restore(BARD, raw({ slots: [99, -1, 'x'] }), 6).slots).toEqual([4, 0, 2]);
  });

  it('resources are clamped to their maximum (Bardic Inspiration ≤ 4)', () => {
    expect(restore(BARD, raw({ resources: { inspiration: 12, enthral: -1 } }), 6).resources).toMatchObject({ inspiration: 4, enthral: 0 });
  });

  it('Hit Dice are clamped to 0…level', () => {
    expect(restore(BARD, raw({ hitDice: 20 }), 6).hitDice).toBe(5);
  });

  it('exhaustion is clamped to 0…6', () => {
    expect(restore(BARD, raw({ exhaustion: 12 }), 6).exhaustion).toBe(6);
    expect(restore(BARD, raw({ exhaustion: -2 }), 6).exhaustion).toBe(0);
  });

  it('PHB p.197: death saves are 0…3 each', () => {
    const s = restore(BARD, raw({ hp: 0, death: { s: 9, f: -1, stable: false, dead: false, wakesAt: null } }), 6);
    expect(s.death.s).toBeLessThanOrEqual(3);
    expect(s.death.f).toBe(0);
  });

  it('PHB p.197: a third recorded failure means the character is dead', () => {
    const s = restore(BARD, raw({ hp: 0, death: { s: 0, f: 3, stable: false, dead: false, wakesAt: null } }), 6);
    expect(s.death.f < 3 || isDead(s)).toBe(true);
  });

  it('PHB p.197: a third recorded success means the character is stable', () => {
    const s = restore(BARD, raw({ hp: 0, death: { s: 3, f: 0, stable: false, dead: false, wakesAt: null } }), 6);
    expect(s.death.s < 3 || s.death.stable).toBe(true);
  });

  it('PHB p.197: a conscious character has no death saves recorded', () => {
    const s = restore(BARD, raw({ hp: 20, death: { s: 2, f: 2, stable: true, dead: false, wakesAt: 5 } }), 6);
    expect(s.death).toMatchObject({ s: 0, f: 0, stable: false });
  });

  it('a dead character is at 0 HP and concentrating on nothing', () => {
    const s = restore(BARD, raw({ hp: 20, death: { s: 0, f: 3, stable: false, dead: true, wakesAt: null }, conc: { spell: 'Heroism', slot: 1, startedAt: 0, endsAt: null, target: 'self' } }), 6);
    expect(s.hp).toBe(0);
    expect(s.conc).toBeNull();
    expect(isDead(s)).toBe(true);
  });

  it('unknown and duplicate conditions are dropped', () => {
    const s = restore(BARD, raw({ conditions: [{ id: 'zombified', endsAt: null }, { id: 'prone', endsAt: null }, { id: 'prone', endsAt: 99 }] }), 6);
    expect(s.conditions.map(c => c.id)).toEqual(['prone']);
  });

  it('concentration on a spell the character doesn’t have is dropped', () => {
    expect(restore(BARD, raw({ conc: { spell: 'Wish', slot: 9, startedAt: 0, endsAt: null, target: null } }), 6).conc).toBeNull();
  });

  it('PHB p.203: a pending concentration DC is never below 10', () => {
    const s = restore(BARD, raw({ conc: { spell: 'Heroism', slot: 1, startedAt: 0, endsAt: null, target: 'self' }, concSaves: [3, 14] }), 6);
    expect(s.concSaves).toEqual([10, 14]);
  });

  it('pending concentration saves without concentration are dropped', () => {
    expect(restore(BARD, raw({ conc: null, concSaves: [12] }), 6).concSaves).toEqual([]);
  });

  it('TCoE p.13: the prepared list keeps only preparable artificer spells, no duplicates, at most 7', () => {
    const base = structuredClone(fresh(ARTIFICER));
    const s = restore(ARTIFICER, { ...base, prepared: ['Shield', 'Wish', 'Web', 'Web', 'Grease'] });
    expect(s.prepared).toEqual(['Web', 'Grease']);
  });

  it('a known caster has no prepared list', () => {
    expect(restore(BARD, raw({ prepared: ['Shatter'] }), 6).prepared).toEqual([]);
  });

  it('TCoE p.18: a saved cannon’s HP is clamped to 35', () => {
    const base = structuredClone(fresh(ARTIFICER));
    const s = restore(ARTIFICER, { ...base, cannon: { form: 'flame', size: 'small', hp: 500, temp: 0, createdAt: 0, endsAt: base.clock.now + 100, inRange: true } });
    expect(s.cannon!.hp).toBe(35);
  });

  it('TCoE p.18: a saved cannon can’t have more than 1 hour left', () => {
    const base = structuredClone(fresh(ARTIFICER));
    const s = restore(ARTIFICER, { ...base, cannon: { form: 'flame', size: 'small', hp: 20, temp: 0, createdAt: base.clock.now, endsAt: base.clock.now + 10 * 3600, inRange: true } });
    expect(s.cannon!.endsAt - s.clock.now).toBeLessThanOrEqual(3600);
  });

  it('a cannon is dropped for a character who can’t build one', () => {
    const s = restore(BARD, raw({ cannon: { form: 'flame', size: 'small', hp: 10, temp: 0, createdAt: 0, endsAt: 99999, inRange: true } }), 6);
    expect(s.cannon).toBeNull();
  });

  it('TCoE p.12: at most INT mod (4) tinkered objects survive, keeping the newest', () => {
    const base = structuredClone(fresh(ARTIFICER));
    const tinkered = Array.from({ length: 7 }, (_, i) => ({ id: `t${i}`, text: `object ${i}`, at: i }));
    const s = restore(ARTIFICER, { ...base, tinkered });
    expect(s.tinkered.map(x => x.text)).toEqual(['object 3', 'object 4', 'object 5', 'object 6']);
  });

  it('house rule: sanity is clamped to 0…6', () => {
    expect(restore(BARD, raw({ sanity: 40 }), nums(BARD).sanityMax).sanity).toBe(6);
    expect(restore(BARD, raw({ sanity: -1 }), nums(BARD).sanityMax).sanity).toBe(0);
  });

  it('unknown hand items fall back to the starting hands', () => {
    const s = restore(BARD, raw({ hands: { left: 'vorpal-sword', right: 'rapier' } }), 6);
    expect(s.hands).toEqual({ left: null, right: 'rapier' });
  });

  it('temporary HP can’t be negative', () => {
    expect(restore(BARD, raw({ temp: -5 }), 6).temp).toBe(0);
  });
});
