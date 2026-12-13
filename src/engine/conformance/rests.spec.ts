/**
 * Rules conformance: short and long rests, Hit Dice, Song of Rest (PHB p.186, p.54).
 */
import { DAY, HOUR } from '../core';
import { ARTIFICER, BARD } from '../characters';
import { CharacterDef } from '../defs';
import { Sim, faces } from '../testing/helpers';

const hurt = (def: CharacterDef, dmg: number) => { const t = new Sim(def); t.do({ type: 'damage', amount: dmg }); return t; };

describe('short rest (PHB p.186)', () => {
  it('PHB p.54 Font of Inspiration (bard 5): Bardic Inspiration returns on a short rest', () => {
    const t = new Sim(BARD);
    t.do({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Artificer' });
    t.do({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Rogue' });
    t.do({ type: 'shortRest' });
    expect(t.s.resources['inspiration']).toBe(4);
  });

  it('XGtE p.14: Enthralling Performance returns on a short rest', () => {
    const t = new Sim(BARD);
    t.do({ type: 'useResource', resource: 'enthral', use: 'perform' });
    t.do({ type: 'shortRest' });
    expect(t.s.resources['enthral']).toBe(1);
  });

  it('PHB p.53 / TCoE p.12: neither class regains spell slots on a short rest', () => {
    const w = new Sim(BARD);
    w.do({ type: 'cast', spell: 'Shatter' });
    w.do({ type: 'shortRest' });
    expect(w.s.slots).toEqual([4, 2, 2]);
    const f = new Sim(ARTIFICER);
    f.do({ type: 'cast', spell: 'Web' });
    f.do({ type: 'shortRest' });
    expect(f.s.slots).toEqual([4, 2]);
  });

  it('TCoE p.14: Flash of Genius doesn’t return on a short rest', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'flashOfGenius', target: 'my save' });
    t.do({ type: 'shortRest' });
    expect(t.s.resources['flash']).toBe(3);
  });

  it('TCoE p.18: the free Eldritch Cannon build doesn’t return on a short rest', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'smiths' });
    t.do({ type: 'buildCannon', form: 'ballista' });
    t.do({ type: 'shortRest' });
    expect(t.s.resources['cannon-free']).toBe(0);
  });

  it('PHB p.186: a short rest alone restores no hit points', () => {
    const t = hurt(BARD, 10);
    t.do({ type: 'shortRest' });
    expect(t.s.hp).toBe(28);
  });

  it('PHB p.186: you can’t rest during combat', () => {
    new Sim(BARD).fight().refuse({ type: 'shortRest' });
  });

  it('PHB p.197: a dying character can’t take a short rest', () => {
    hurt(BARD, 38).refuse({ type: 'shortRest' });
  });
});

describe('Hit Dice (PHB p.186)', () => {
  it('each Hit Die heals its roll + CON mod (Bard: d8 5 + 2 = 7)', () => {
    const t = hurt(BARD, 20);
    t.do({ type: 'shortRest' });
    t.do({ type: 'spendHitDie', face: 5 });
    expect(t.s.hp).toBe(18 + 7);
    expect(t.s.hitDice).toBe(4);
  });

  it('each Hit Die heals its roll + CON mod (Artificer: d8 5 + 3 = 8)', () => {
    const t = hurt(ARTIFICER, 20);
    t.do({ type: 'shortRest' });
    t.do({ type: 'spendHitDie', face: 5 });
    expect(t.s.hp).toBe(39 + 8);
  });

  it('a rolled Hit Die uses a d8 (rolled 6 → +9 for Artificer)', () => {
    const t = hurt(ARTIFICER, 20);
    t.rng = faces({ sides: 8, face: 6 });
    t.do({ type: 'shortRest' });
    t.do({ type: 'spendHitDie' });
    expect(t.s.hp).toBe(39 + 9);
  });

  it('several Hit Dice can be spent in one short rest', () => {
    const t = hurt(BARD, 30);
    t.do({ type: 'shortRest' });
    t.do({ type: 'spendHitDie', face: 3 });
    t.do({ type: 'spendHitDie', face: 4 });
    expect(t.s.hp).toBe(8 + 5 + 6);
    expect(t.s.hitDice).toBe(3);
  });

  it('a character has Hit Dice equal to their level', () => {
    expect(new Sim(BARD).s.hitDice).toBe(5);
    expect(new Sim(ARTIFICER).s.hitDice).toBe(7);
  });

  it('with no Hit Dice left, none can be spent', () => {
    const t = hurt(BARD, 30);
    t.do({ type: 'edit', field: 'hitDice', value: 0 });
    t.do({ type: 'shortRest' });
    t.refuse({ type: 'spendHitDie', face: 4 });
  });

  it('Hit Dice are spent at the end of a short rest — not at other times', () => {
    hurt(BARD, 10).refuse({ type: 'spendHitDie', face: 4 });
  });

  it('once back on the road, the rest is over and Hit Dice can’t be spent', () => {
    const t = hurt(BARD, 30);
    t.do({ type: 'shortRest' });
    t.do({ type: 'finishRest' });
    t.refuse({ type: 'spendHitDie', face: 4 });
  });

  it('Hit Die healing can’t exceed the HP maximum', () => {
    const t = hurt(BARD, 3);
    t.do({ type: 'shortRest' });
    t.do({ type: 'spendHitDie', face: 8 });
    expect(t.s.hp).toBe(38);
  });

  it('a physical d8 must show 1–8', () => {
    const t = hurt(BARD, 10);
    t.do({ type: 'shortRest' });
    t.refuse({ type: 'spendHitDie', face: 9 });
    t.refuse({ type: 'spendHitDie', face: 0 });
  });
});

describe('Song of Rest (PHB p.54)', () => {
  // The extra die is rolled once per creature at the end of the rest; these tests
  // only look at the outcome after the rest is over.
  it('spending Hit Dice during a performed rest heals an extra 1d6 by the end of it', () => {
    const t = hurt(BARD, 30);
    t.rng = faces({ sides: 6, face: 4 });
    t.do({ type: 'shortRest', song: 'd6' });
    t.do({ type: 'spendHitDie', face: 3 });
    t.do({ type: 'finishRest' });
    expect(t.s.hp).toBe(8 + 3 + 2 + 4);
  });

  it('the extra die applies only once per rest, however many Hit Dice are spent', () => {
    const t = hurt(BARD, 30);
    t.rng = faces({ sides: 6, face: 4 }, { sides: 6, face: 6 });
    t.do({ type: 'shortRest', song: 'd6' });
    t.do({ type: 'spendHitDie', face: 3 });
    t.do({ type: 'spendHitDie', face: 3 });
    t.do({ type: 'finishRest' });
    expect(t.s.hp).toBe(8 + (3 + 2) + (3 + 2) + 4);
  });

  it('no Hit Dice spent, no extra healing', () => {
    const t = hurt(BARD, 30);
    t.rng = faces({ sides: 6, face: 4 });
    t.do({ type: 'shortRest', song: 'd6' });
    t.do({ type: 'finishRest' });
    expect(t.s.hp).toBe(8);
  });

  it('without a performance there is no extra die', () => {
    const t = hurt(BARD, 30);
    t.do({ type: 'shortRest' });
    t.do({ type: 'spendHitDie', face: 3 });
    t.do({ type: 'finishRest' });
    expect(t.s.hp).toBe(8 + 5);
  });
});

describe('long rest (PHB p.186)', () => {
  it('restores all lost hit points', () => {
    const t = hurt(ARTIFICER, 40);
    t.do({ type: 'longRest' });
    expect(t.s.hp).toBe(59);
  });

  it('restores all spell slots', () => {
    const t = new Sim(BARD);
    t.do({ type: 'cast', spell: 'Healing Word' });
    t.do({ type: 'cast', spell: 'Shatter' });
    t.do({ type: 'cast', spell: 'Hypnotic Pattern' });
    t.do({ type: 'longRest' });
    expect(t.s.slots).toEqual([4, 3, 2]);
  });

  it('restores long-rest features: Flash of Genius and the free cannon build', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'flashOfGenius', target: 'Bard' });
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'smiths' });
    t.do({ type: 'buildCannon', form: 'protector' });
    t.do({ type: 'longRest' });
    expect(t.s.resources['flash']).toBe(4);
    expect(t.s.resources['cannon-free']).toBe(1);
  });

  it('restores short-rest features too', () => {
    const t = new Sim(BARD);
    t.do({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Artificer' });
    t.do({ type: 'useResource', resource: 'enthral', use: 'perform' });
    t.do({ type: 'longRest' });
    expect(t.s.resources['inspiration']).toBe(4);
    expect(t.s.resources['enthral']).toBe(1);
  });

  it('doesn’t replenish consumables (potions, healer’s kit uses, bolts)', () => {
    const t = new Sim(BARD);
    t.do({ type: 'useResource', resource: 'potion', use: 'drink' });
    t.do({ type: 'editResource', resource: 'bolts', value: 12 });
    t.do({ type: 'longRest' });
    expect(t.s.resources['potion']).toBe(3);
    expect(t.s.resources['bolts']).toBe(12);
  });

  it('regains spent Hit Dice up to half your total, rounded down (Artificer 7 → 3)', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'edit', field: 'hitDice', value: 0 });
    t.do({ type: 'longRest' });
    expect(t.s.hitDice).toBe(3);
  });

  it('regains spent Hit Dice up to half your total, rounded down (Bard: half of 5 is 2, so 1 → 3)', () => {
    const t = new Sim(BARD);
    t.do({ type: 'edit', field: 'hitDice', value: 1 });
    t.do({ type: 'longRest' });
    expect(t.s.hitDice).toBe(3);
  });

  it('regains at least one Hit Die (a level-1 character)', () => {
    const rookie: CharacterDef = { ...BARD, level: 1 };
    const t = new Sim(rookie);
    t.do({ type: 'edit', field: 'hitDice', value: 0 });
    t.do({ type: 'longRest' });
    expect(t.s.hitDice).toBe(1);
  });

  it('never exceeds your total Hit Dice', () => {
    const t = new Sim(BARD);
    t.do({ type: 'edit', field: 'hitDice', value: 4 });
    t.do({ type: 'longRest' });
    expect(t.s.hitDice).toBe(5);
  });

  it('PHB p.291: reduces exhaustion by one level', () => {
    const t = new Sim(BARD);
    t.do({ type: 'setExhaustion', level: 3 });
    t.do({ type: 'longRest' });
    expect(t.s.exhaustion).toBe(2);
  });

  it('PHB p.198: temporary hit points end when you finish a long rest', () => {
    const t = new Sim(BARD);
    t.do({ type: 'gainTemp', amount: 8 });
    t.do({ type: 'longRest' });
    expect(t.s.temp).toBe(0);
  });

  it('a character must have at least 1 hit point at the start to benefit', () => {
    const t = hurt(BARD, 38);
    t.do({ type: 'stabilized' });
    t.refuse({ type: 'longRest' });
  });

  it('only one long rest in a 24-hour period', () => {
    const t = new Sim(BARD);
    t.do({ type: 'longRest' });
    t.refuse({ type: 'longRest' });
    t.do({ type: 'advance', seconds: 8 * HOUR });
    t.refuse({ type: 'longRest' });
  });

  it('a new long rest is possible 24 hours after the last one began', () => {
    const t = new Sim(BARD);
    t.do({ type: 'longRest' });
    t.do({ type: 'advance', seconds: DAY - 8 * HOUR });
    t.do({ type: 'longRest' });
  });

  it('force overrides the 24-hour limit (DM ruling)', () => {
    const t = new Sim(BARD);
    t.do({ type: 'longRest' });
    t.do({ type: 'longRest', force: true });
  });

  it('you can’t take a long rest during combat', () => {
    new Sim(BARD).fight().refuse({ type: 'longRest' });
  });

  it('TCoE p.13: the prepared list can be changed after finishing a long rest', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'longRest' });
    t.do({ type: 'togglePrepared', spell: 'Grease' });
    expect(t.s.prepared).not.toContain('Grease');
  });
});
