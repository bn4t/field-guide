/**
 * Rules conformance: Artificer features (TCoE pp. 9–18) — Eldritch Cannon,
 * Flash of Genius, Magical Tinkering.
 */
import { ARTIFICER } from '../characters';
import { cannonMax, spell } from '../derive';
import { apply } from '../engine';
import { Sim } from '../testing/helpers';

/** Artificer with smith's tools in his right hand (wand stowed), outside combat. */
const withTools = () => { const t = new Sim(ARTIFICER); t.do({ type: 'stow', hand: 'right' }); t.do({ type: 'equip', hand: 'right', item: 'smiths' }); return t; };
const withCannon = (form: 'ballista' | 'flame' | 'protector' = 'ballista') => { const t = withTools(); t.do({ type: 'buildCannon', form }); return t; };
/** In combat on Artificer's turn, with smith's tools drawn via the free stow + free draw. */
const fightWithTools = () => { const t = new Sim(ARTIFICER).fight(); t.do({ type: 'stow', hand: 'right' }); t.do({ type: 'equip', hand: 'right', item: 'smiths' }); return t; };

describe('Eldritch Cannon — creation (TCoE p.18)', () => {
  it('creating the cannon takes an action', () => {
    const t = fightWithTools();
    t.do({ type: 'buildCannon', form: 'ballista' });
    expect(t.s.combat!.action).toBe(true);
  });

  it('needs smith’s tools or woodcarver’s tools in hand (the wand isn’t enough)', () => {
    new Sim(ARTIFICER).refuse({ type: 'buildCannon', form: 'ballista' });
  });

  it('other tools (thieves’ tools) don’t qualify', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'thieves' });
    t.refuse({ type: 'buildCannon', form: 'ballista' });
  });

  it('the first cannon after a long rest is free: no spell slot', () => {
    const t = withCannon();
    expect(t.s.slots).toEqual([4, 3]);
    expect(t.s.resources['cannon-free']).toBe(0);
  });

  it('later cannons expend a spell slot (the lowest available)', () => {
    const t = withCannon();
    t.do({ type: 'dismissCannon' });
    t.do({ type: 'buildCannon', form: 'flame' });
    expect(t.s.slots).toEqual([3, 3]);
  });

  it('with the free build used, a 2nd-level slot is used once 1st-level slots are gone', () => {
    const t = withCannon();
    t.do({ type: 'dismissCannon' });
    t.do({ type: 'editSlots', level: 1, value: 0 });
    t.do({ type: 'buildCannon', form: 'flame' });
    expect(t.s.slots).toEqual([0, 2]);
  });

  it('with the free build used and no slots left, no cannon can be created', () => {
    const t = withCannon();
    t.do({ type: 'dismissCannon' });
    t.do({ type: 'editSlots', level: 1, value: 0 });
    t.do({ type: 'editSlots', level: 2, value: 0 });
    t.refuse({ type: 'buildCannon', form: 'flame' });
  });

  it('only one cannon at a time: you can’t create one while yours is present', () => {
    const t = withCannon();
    t.refuse({ type: 'buildCannon', form: 'flame' });
  });

  it('the cannon has 5 × artificer level = 35 hit points', () => {
    expect(withCannon().s.cannon!.hp).toBe(35);
    expect(cannonMax(ARTIFICER)).toBe(35);
  });

  it('can’t be created while incapacitated', () => {
    const t = withTools();
    t.do({ type: 'toggleCondition', condition: 'stunned' });
    t.refuse({ type: 'buildCannon', form: 'ballista' });
  });
});

describe('Eldritch Cannon — activation (TCoE p.18)', () => {
  it('activating takes a bonus action (not the action)', () => {
    const t = fightWithTools();
    t.do({ type: 'buildCannon', form: 'ballista' });
    t.nextTurn();
    t.do({ type: 'activateCannon' });
    expect(t.s.combat!.bonus).toBe(true);
    expect(t.s.combat!.action).toBe(false);
  });

  it('only once per turn (one bonus action)', () => {
    const t = fightWithTools();
    t.do({ type: 'buildCannon', form: 'ballista' });
    t.do({ type: 'activateCannon' });
    t.refuse({ type: 'activateCannon' });
  });

  it('you must be within 60 feet of it', () => {
    const t = withCannon();
    t.do({ type: 'cannonRange', inRange: false });
    t.refuse({ type: 'activateCannon' });
    t.do({ type: 'cannonRange', inRange: true });
    t.do({ type: 'activateCannon' });
  });

  it('activation needs you able to act', () => {
    const t = withCannon();
    t.do({ type: 'toggleCondition', condition: 'incapacitated' });
    t.refuse({ type: 'activateCannon' });
  });

  it('Protector: the cannon and you (within 10 ft) gain the temporary hit points', () => {
    const t = withCannon('protector');
    t.do({ type: 'activateCannon', protect: { amount: 7, self: true } });
    expect(t.s.temp).toBe(7);
    expect(t.s.cannon!.temp).toBe(7);
  });

  it('PHB p.198: Protector temporary hit points don’t stack — a lower roll leaves the higher', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'smiths' });
    t.do({ type: 'buildCannon', form: 'protector' });
    t.do({ type: 'activateCannon', protect: { amount: 9, self: true } });
    t.nextTurn();
    t.do({ type: 'activateCannon', protect: { amount: 5, self: true } });
    expect(t.s.temp).toBe(9);
    expect(t.s.cannon!.temp).toBe(9);
  });

  it('only the Protector grants temporary HP: activating a Force Ballista grants none', () => {
    const t = withCannon('ballista');
    const r = apply(ARTIFICER, t.s, { type: 'activateCannon', protect: { amount: 7, self: true } }, t.rng);
    expect(r.ok ? [r.state.temp, r.state.cannon!.temp] : [0, 0]).toEqual([0, 0]);
  });

  it('Protector: you needn’t include yourself', () => {
    const t = withCannon('protector');
    t.do({ type: 'activateCannon', protect: { amount: 6, self: false } });
    expect(t.s.temp).toBe(0);
    expect(t.s.cannon!.temp).toBe(6);
  });
});

describe('Eldritch Cannon — damage, repair, dismissal (TCoE p.18)', () => {
  it('damage reduces its hit points', () => {
    const t = withCannon();
    t.do({ type: 'damageCannon', amount: 10 });
    expect(t.s.cannon!.hp).toBe(25);
  });

  it('its temporary hit points absorb damage first', () => {
    const t = withCannon('protector');
    t.do({ type: 'activateCannon', protect: { amount: 6, self: false } });
    t.do({ type: 'damageCannon', amount: 10 });
    expect(t.s.cannon!.temp).toBe(0);
    expect(t.s.cannon!.hp).toBe(31);
  });

  it('it disappears when reduced to 0 hit points', () => {
    const t = withCannon();
    t.do({ type: 'damageCannon', amount: 35 });
    expect(t.s.cannon).toBeNull();
  });

  it('Mending restores 2d6 hit points to it', () => {
    expect(spell(ARTIFICER, 'Mending')!.rolls!(0)[0].spec).toBe('2d6');
    const t = withCannon();
    t.do({ type: 'damageCannon', amount: 10 });
    t.do({ type: 'healCannon', amount: 7 });
    expect(t.s.cannon!.hp).toBe(32);
  });

  it('repairs can’t exceed its hit point maximum', () => {
    const t = withCannon();
    t.do({ type: 'damageCannon', amount: 3 });
    t.do({ type: 'healCannon', amount: 12 });
    expect(t.s.cannon!.hp).toBe(35);
  });

  it('dismissing it early takes an action', () => {
    const t = fightWithTools();
    t.do({ type: 'buildCannon', form: 'ballista' });
    t.nextTurn();
    t.do({ type: 'dismissCannon' });
    expect(t.s.cannon).toBeNull();
    expect(t.s.combat!.action).toBe(true);
  });

  it('dismissing doesn’t refund the free build', () => {
    const t = withCannon();
    t.do({ type: 'dismissCannon' });
    expect(t.s.resources['cannon-free']).toBe(0);
  });

  it('once it’s gone, a new one can be created', () => {
    const t = withCannon();
    t.do({ type: 'damageCannon', amount: 99 });
    t.do({ type: 'buildCannon', form: 'protector' });
    expect(t.s.cannon!.form).toBe('protector');
  });
});

describe('Flash of Genius (TCoE p.14)', () => {
  it('uses your reaction', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'endTurn' });
    t.do({ type: 'flashOfGenius', target: 'Bard’s DEX save' });
    expect(t.s.combat!.reaction).toBe(true);
    t.refuse({ type: 'cast', spell: 'Shield' });
  });

  it('can be used on another creature’s turn', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'endTurn' });
    t.do({ type: 'flashOfGenius', target: 'Bard’s save' });
    expect(t.s.resources['flash']).toBe(3);
  });

  it('a number of times equal to your INT mod (4), then no more until a long rest', () => {
    const t = new Sim(ARTIFICER);
    for (let i = 0; i < 4; i++) t.do({ type: 'flashOfGenius', target: 'a check' });
    expect(t.s.resources['flash']).toBe(0);
    t.refuse({ type: 'flashOfGenius', target: 'a check' });
    t.do({ type: 'longRest' });
    expect(t.s.resources['flash']).toBe(4);
  });

  it('needs your reaction to be available', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'endTurn' });
    t.do({ type: 'cast', spell: 'Shield' });
    t.refuse({ type: 'flashOfGenius', target: 'my save' });
  });
});

describe('Magical Tinkering (TCoE p.12)', () => {
  const tinkerer = () => { const t = new Sim(ARTIFICER); t.do({ type: 'stow', hand: 'right' }); t.do({ type: 'equip', hand: 'right', item: 'tinkers' }); return t; };

  it('needs thieves’ tools or artisan’s tools in hand', () => {
    new Sim(ARTIFICER).refuse({ type: 'tinker', text: 'a pebble that glows' });
  });

  it('takes an action', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'thieves' });
    t.do({ type: 'tinker', text: 'a coin that whispers' });
    expect(t.s.combat!.action).toBe(true);
  });

  it('up to INT mod (4) objects at once', () => {
    const t = tinkerer();
    for (const x of ['a', 'b', 'c', 'd']) t.do({ type: 'tinker', text: `object ${x}` });
    expect(t.s.tinkered).toHaveLength(4);
  });

  it('exceeding the maximum ends the oldest property', () => {
    const t = tinkerer();
    for (const x of ['a', 'b', 'c', 'd', 'e']) t.do({ type: 'tinker', text: `object ${x}` });
    expect(t.s.tinkered.map(x => x.text)).toEqual(['object b', 'object c', 'object d', 'object e']);
  });

  it('ending one property takes an action', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'tinkers' });
    t.do({ type: 'tinker', text: 'a humming spoon' });
    t.nextTurn();
    t.do({ type: 'untinker', id: t.s.tinkered[0].id });
    expect(t.s.tinkered).toHaveLength(0);
    expect(t.s.combat!.action).toBe(true);
  });
});
