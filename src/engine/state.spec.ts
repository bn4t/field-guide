import { CLOCK_START } from './core';
import { ARTIFICER, BARD } from './characters';
import { nums } from './derive';
import { fresh, restore } from './state';

describe('state: fresh', () => {
  it('starts fully rested at 08:00 on day 1', () => {
    const s = fresh(ARTIFICER);
    expect(s).toMatchObject({ hp: 59, temp: 0, hitDice: 7, slots: [4, 3], clock: { now: CLOCK_START, lastLongRest: null } });
    expect(s.resources).toEqual({ flash: 4, 'cannon-free': 1, bolts: 20 });
    expect(s.hands).toEqual({ left: 'shield', right: 'wand' });
    expect(s.sanity).toBeNull();
  });
  it('gives Bard a sanity track', () => {
    expect(fresh(BARD, nums(BARD).sanityMax).sanity).toBe(6);
  });
});

describe('state: restore', () => {
  it('round-trips a state', () => {
    const s = fresh(BARD, 6);
    s.hp = 12; s.slots = [1, 2, 0]; s.conditions = [{ id: 'prone', endsAt: null }];
    expect(restore(BARD, JSON.parse(JSON.stringify(s)), 6)).toEqual(s);
  });
  it('rejects garbage', () => {
    for (const bad of [null, 1, 'x', [], { v: 2 }]) expect(restore(ARTIFICER, bad)).toEqual(fresh(ARTIFICER));
  });
  it('clamps out-of-range numbers', () => {
    const s = restore(ARTIFICER, { ...fresh(ARTIFICER), hp: 900, temp: -4, hitDice: 99, slots: [9, -1], exhaustion: 5, resources: { flash: 99 } });
    // Exhaustion 4+ halves the HP maximum.
    expect(s.hp).toBe(29);
    expect(s.temp).toBe(0);
    expect(s.hitDice).toBe(7);
    expect(s.slots).toEqual([4, 0]);
    expect(s.exhaustion).toBe(5);
    expect(s.resources['flash']).toBe(4);
  });
  it('PHB p.291: exhaustion 6 (clamped from 12) is death, at 0 HP', () => {
    const s = restore(ARTIFICER, { ...fresh(ARTIFICER), exhaustion: 12 });
    expect(s.exhaustion).toBe(6);
    expect(s.death.dead).toBe(true);
    expect(s.hp).toBe(0);
  });
  it('another character’s save restores as a fresh character', () => {
    const s = restore(ARTIFICER, { ...fresh(BARD), hp: 3 });
    expect(s.id).toBe('artificer');
    expect(s.hp).toBe(ARTIFICER.hpMax);
  });
  it('drops unknown conditions, spells, hand items and duplicate ids', () => {
    const s = restore(ARTIFICER, {
      ...fresh(ARTIFICER),
      conditions: [{ id: 'prone', endsAt: null }, { id: 'prone', endsAt: null }, { id: 'sleepy' }],
      prepared: ['Web', 'Fireball', 'Web', 'Shield'],
      conc: { spell: 'Fireball', slot: 3, startedAt: 0, endsAt: null, target: null },
      hands: { left: 'lightsaber', right: 'wand' },
      inventory: [{ id: 'a', name: 'Rope', quantity: 2, notes: '' }, { id: 'a', name: 'Rope 2', quantity: 1, notes: '' }, { name: '' }],
    });
    expect(s.conditions).toEqual([{ id: 'prone', endsAt: null }]);
    expect(s.prepared).toEqual(['Web']);
    expect(s.conc).toBeNull();
    // The inventory no longer has the armor-and-shield or the wand, so neither can be in hand.
    expect(s.hands).toEqual({ left: null, right: null });
    expect(s.inventory.map(i => i.id)).toEqual(['a', 'a-2']);
  });
  it('clears death saves for a conscious character', () => {
    const s = restore(BARD, { ...fresh(BARD), hp: 10, death: { s: 2, f: 1, stable: true, dead: false, wakesAt: 5 } });
    expect(s.death).toEqual({ s: 0, f: 0, stable: false, dead: false, wakesAt: null });
  });
  it('drops pending concentration saves without concentration', () => {
    const s = restore(BARD, { ...fresh(BARD), conc: null, concSaves: [12] });
    expect(s.concSaves).toEqual([]);
  });
  it('limits the prepared list to the prepared maximum', () => {
    const small = { ...ARTIFICER, spellcasting: { ...ARTIFICER.spellcasting, preparedMax: 3 } };
    expect(restore(small, { ...fresh(small), prepared: ARTIFICER.defaultPrepared }).prepared).toEqual(ARTIFICER.defaultPrepared.slice(0, 3));
  });
});
