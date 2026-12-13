/**
 * Rules conformance: game time. A round is 6 seconds (PHB p.189); durations
 * run on the clock; rests and long casting times take real game time.
 */
import { HOUR, MINUTE, ROUND } from '../core';
import { ARTIFICER, BARD } from '../characters';
import { hasCondition } from '../derive';
import { Sim } from '../testing/helpers';

const cannonUp = () => {
  const t = new Sim(ARTIFICER);
  t.do({ type: 'stow', hand: 'right' });
  t.do({ type: 'equip', hand: 'right', item: 'smiths' });
  t.do({ type: 'buildCannon', form: 'ballista' });
  return t;
};

describe('rounds and the clock', () => {
  it('PHB p.189: a round is 6 seconds', () => expect(ROUND).toBe(6));

  it('PHB p.189: your first turn starts the moment combat starts — no time passes', () => {
    const t = new Sim(BARD);
    const start = t.s.clock.now;
    t.fight();
    expect(t.s.clock.now).toBe(start);
  });

  it('PHB p.189: each later turn of yours is one round (6 s) after the previous one', () => {
    const t = new Sim(BARD);
    const start = t.s.clock.now;
    t.fight().nextTurn().nextTurn();
    expect(t.s.combat!.round).toBe(3);
    expect(t.s.clock.now).toBe(start + 2 * ROUND);
  });

  it('PHB p.189: a 3-round fight has taken 18 seconds when it ends', () => {
    const t = new Sim(BARD);
    const start = t.s.clock.now;
    t.fight().nextTurn().nextTurn();
    t.do({ type: 'endCombat' });
    expect(t.s.clock.now).toBe(start + 3 * ROUND);
  });

  it('in combat time moves round by round; skipping ahead is refused', () => {
    new Sim(BARD).fight().refuse({ type: 'advance', seconds: MINUTE });
  });

  it('outside combat time can be advanced', () => {
    const t = new Sim(BARD);
    const start = t.s.clock.now;
    t.do({ type: 'advance', seconds: 90 });
    expect(t.s.clock.now).toBe(start + 90);
  });
});

describe('durations expire on the clock', () => {
  it('a condition with a 1-minute duration ends after 60 s', () => {
    const t = new Sim(BARD);
    t.do({ type: 'toggleCondition', condition: 'poisoned', durationSec: MINUTE });
    t.do({ type: 'advance', seconds: 59 });
    expect(hasCondition(t.s, 'poisoned')).toBe(true);
    t.do({ type: 'advance', seconds: 1 });
    expect(hasCondition(t.s, 'poisoned')).toBe(false);
  });

  it('a 1-minute condition ends after 10 rounds of combat', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'toggleCondition', condition: 'poisoned', durationSec: MINUTE });
    for (let i = 0; i < 9; i++) t.nextTurn();
    expect(hasCondition(t.s, 'poisoned')).toBe(true);
    t.nextTurn();
    expect(hasCondition(t.s, 'poisoned')).toBe(false);
  });

  it('a tracked effect ends when its time is up', () => {
    const t = new Sim(BARD);
    t.do({ type: 'addEffect', name: 'Bless from the cleric', seconds: MINUTE });
    t.do({ type: 'advance', seconds: MINUTE });
    expect(t.s.effects).toHaveLength(0);
  });

  it('PHB p.246: Grease lasts 1 minute without concentration', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'cast', spell: 'Grease' });
    expect(t.s.conc).toBeNull();
    expect(t.s.effects.some(e => /Grease/.test(e.name))).toBe(true);
    t.do({ type: 'advance', seconds: MINUTE });
    expect(t.s.effects.some(e => /Grease/.test(e.name))).toBe(false);
  });

  it('PHB p.260: Minor Illusion lasts 1 minute', () => {
    const t = new Sim(BARD);
    t.do({ type: 'cast', spell: 'Minor Illusion' });
    t.do({ type: 'advance', seconds: 59 });
    expect(t.s.effects).toHaveLength(1);
    t.do({ type: 'advance', seconds: 1 });
    expect(t.s.effects).toHaveLength(0);
  });

  it('a concentration spell cast in combat keeps running on the clock after the fight (Faerie Fire)', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'cast', spell: 'Faerie Fire' });
    t.nextTurn().nextTurn();
    t.do({ type: 'endCombat' });
    t.do({ type: 'advance', seconds: MINUTE - 3 * ROUND - 1 });
    expect(t.s.conc?.spell).toBe('Faerie Fire');
    t.do({ type: 'advance', seconds: 1 });
    expect(t.s.conc).toBeNull();
  });
});

describe('feature durations', () => {
  it('TCoE p.18: the Eldritch Cannon vanishes after 1 hour', () => {
    const t = cannonUp();
    t.do({ type: 'advance', seconds: HOUR - 1 });
    expect(t.s.cannon).not.toBeNull();
    t.do({ type: 'advance', seconds: 1 });
    expect(t.s.cannon).toBeNull();
  });

  it('TCoE p.18: a cannon built in combat is still there after a short fight', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'smiths' });
    t.do({ type: 'buildCannon', form: 'flame' });
    t.nextTurn().nextTurn();
    t.do({ type: 'endCombat' });
    expect(t.s.cannon).not.toBeNull();
    expect(t.s.cannon!.endsAt - t.s.clock.now).toBe(HOUR - 3 * ROUND);
  });

  it('PHB p.53: a Bardic Inspiration die given to an ally lasts 10 minutes', () => {
    const t = new Sim(BARD);
    t.do({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Artificer' });
    const fx = () => t.s.effects.filter(e => e.tag === 'inspiration-given');
    expect(fx()).toHaveLength(1);
    t.do({ type: 'advance', seconds: 10 * MINUTE - 1 });
    expect(fx()).toHaveLength(1);
    t.do({ type: 'advance', seconds: 1 });
    expect(fx()).toHaveLength(0);
  });

  it('XGtE p.14: Enthralling Performance takes 1 minute of performing', () => {
    const t = new Sim(BARD);
    const start = t.s.clock.now;
    t.do({ type: 'useResource', resource: 'enthral', use: 'perform' });
    expect(t.s.clock.now).toBe(start + MINUTE);
  });

  it('XGtE p.14: the audience is charmed for 1 hour after the performance', () => {
    const t = new Sim(BARD);
    t.do({ type: 'useResource', resource: 'enthral', use: 'perform' });
    const fx = () => t.s.effects.filter(e => e.tag === 'performance');
    expect(fx()).toHaveLength(1);
    expect(fx()[0].endsAt! - t.s.clock.now).toBe(HOUR);
    t.do({ type: 'advance', seconds: HOUR });
    expect(fx()).toHaveLength(0);
  });

  it('XGtE p.14: a 1-minute performance doesn’t fit in a combat round', () => {
    new Sim(BARD).fight().refuse({ type: 'useResource', resource: 'enthral', use: 'perform' });
  });

  it('PHB p.186: a short rest takes 1 hour', () => {
    const t = new Sim(BARD);
    const start = t.s.clock.now;
    t.do({ type: 'shortRest' });
    expect(t.s.clock.now).toBe(start + HOUR);
  });

  it('PHB p.186: a long rest takes 8 hours', () => {
    const t = new Sim(BARD);
    const start = t.s.clock.now;
    t.do({ type: 'longRest' });
    expect(t.s.clock.now).toBe(start + 8 * HOUR);
  });

  it('PHB p.186 + TCoE p.18: an hour-long short rest outlasts the cannon', () => {
    const t = cannonUp();
    t.do({ type: 'shortRest' });
    expect(t.s.cannon).toBeNull();
  });
});
