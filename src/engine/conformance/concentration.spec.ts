/**
 * Rules conformance: concentration (PHB p.203) and casting times longer than an action (PHB p.202).
 */
import { HOUR, MINUTE } from '../core';
import { ARTIFICER, BARD } from '../characters';
import { hasCondition } from '../derive';
import { Sim } from '../testing/helpers';

const web = () => { const t = new Sim(ARTIFICER); t.do({ type: 'cast', spell: 'Web' }); return t; };

describe('concentration saves', () => {
  it('PHB p.203: taking damage while concentrating calls for a CON save, DC 10 minimum', () => {
    const t = web();
    t.do({ type: 'damage', amount: 7 });
    expect(t.s.concSaves).toEqual([10]);
  });

  it('PHB p.203: the DC is half the damage when that is higher (30 damage → DC 15)', () => {
    const t = web();
    t.do({ type: 'damage', amount: 30 });
    expect(t.s.concSaves).toEqual([15]);
  });

  it.each([[25, 12], [21, 10], [19, 10], [23, 11]])('PHB p.203 + p.7: half the damage rounds down (%i damage → DC %i)', (dmg, dc) => {
    const t = web();
    t.do({ type: 'damage', amount: dmg });
    expect(t.s.concSaves).toEqual([dc]);
  });

  it('Sage Advice: damage absorbed by temporary HP still forces a concentration save', () => {
    const t = web();
    t.do({ type: 'gainTemp', amount: 10 });
    t.do({ type: 'damage', amount: 8 });
    expect(t.s.hp).toBe(59);
    expect(t.s.concSaves).toEqual([10]);
  });

  it('Sage Advice: the DC uses the full damage, including what temp HP absorbed (24 with 10 temp → DC 12)', () => {
    const t = web();
    t.do({ type: 'gainTemp', amount: 10 });
    t.do({ type: 'damage', amount: 24 });
    expect(t.s.concSaves).toEqual([12]);
  });

  it('PHB p.203: each separate source of damage needs its own save — they queue in order', () => {
    const t = web();
    t.do({ type: 'damage', amount: 4 });
    t.do({ type: 'damage', amount: 26 });
    expect(t.s.concSaves).toEqual([10, 13]);
  });

  it('PHB p.203: succeeding keeps concentration and resolves that save', () => {
    const t = web();
    t.do({ type: 'damage', amount: 4 });
    t.do({ type: 'damage', amount: 26 });
    t.do({ type: 'concSave', success: true });
    expect(t.s.conc?.spell).toBe('Web');
    expect(t.s.concSaves).toEqual([13]);
  });

  it('PHB p.203: failing the save ends concentration (and any later saves are moot)', () => {
    const t = web();
    t.do({ type: 'damage', amount: 4 });
    t.do({ type: 'damage', amount: 26 });
    t.do({ type: 'concSave', success: true });
    t.do({ type: 'concSave', success: false });
    expect(t.s.conc).toBeNull();
    expect(t.s.concSaves).toEqual([]);
  });

  it('no save is pending without damage', () => {
    web().refuse({ type: 'concSave', success: true });
  });

  it('PHB p.203: no concentration, no save for damage', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'damage', amount: 12 });
    expect(t.s.concSaves).toEqual([]);
  });
});

describe('what ends concentration', () => {
  it('PHB p.203: casting another concentration spell ends the first', () => {
    const t = new Sim(BARD);
    t.do({ type: 'cast', spell: 'Heroism' });
    t.do({ type: 'cast', spell: 'Tasha’s Hideous Laughter' });
    expect(t.s.conc?.spell).toBe('Tasha’s Hideous Laughter');
  });

  it('PHB p.203: casting a non-concentration spell doesn’t end it', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'cast', spell: 'Faerie Fire' });
    t.do({ type: 'cast', spell: 'Grease' });
    t.do({ type: 'cast', spell: 'Fire Bolt' });
    expect(t.s.conc?.spell).toBe('Faerie Fire');
  });

  it.each(['incapacitated', 'stunned', 'paralyzed', 'unconscious', 'petrified'] as const)(
    'PHB p.203: becoming %s (incapacitated) ends concentration', cond => {
      const t = web();
      t.do({ type: 'toggleCondition', condition: cond });
      expect(t.s.conc).toBeNull();
    });

  it('PHB p.203: conditions that don’t incapacitate (poisoned, prone, grappled) don’t end it', () => {
    const t = web();
    t.do({ type: 'toggleCondition', condition: 'poisoned' });
    t.do({ type: 'toggleCondition', condition: 'prone' });
    t.do({ type: 'toggleCondition', condition: 'grappled' });
    expect(t.s.conc?.spell).toBe('Web');
  });

  it('PHB p.203: being killed ends concentration', () => {
    const t = web();
    t.do({ type: 'damage', amount: 59 + 59 });
    expect(t.s.conc).toBeNull();
  });

  it('PHB p.203: you can end concentration at any time (no action)', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'cast', spell: 'Web' });
    t.do({ type: 'dropConcentration' });
    expect(t.s.conc).toBeNull();
    expect(t.s.combat!.bonus).toBe(false);
  });

  it('PHB p.202: casting a 1-minute spell (Mending) needs concentration while casting, ending the current one', () => {
    const t = web();
    t.do({ type: 'cast', spell: 'Mending' });
    expect(t.s.conc).toBeNull();
  });

  it('PHB p.201–202: a ritual takes 10 minutes longer, so casting it needs concentration and ends the current one', () => {
    const t = web();
    t.do({ type: 'cast', spell: 'Detect Magic', ritual: true });
    expect(t.s.conc?.spell).toBe('Detect Magic');
  });
});

describe('concentration durations on the clock', () => {
  it('PHB p.239: Faerie Fire lasts 1 minute = 10 rounds (still up at the start of round 10, gone at round 11)', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'cast', spell: 'Faerie Fire' });
    for (let r = 2; r <= 10; r++) t.nextTurn();
    expect(t.s.combat!.round).toBe(10);
    expect(t.s.conc?.spell).toBe('Faerie Fire');
    t.nextTurn();
    expect(t.s.conc).toBeNull();
  });

  it('PHB p.287: Web lasts up to 1 hour', () => {
    const t = web();
    t.do({ type: 'advance', seconds: HOUR - 1 });
    expect(t.s.conc?.spell).toBe('Web');
    t.do({ type: 'advance', seconds: 1 });
    expect(t.s.conc).toBeNull();
  });

  it('PHB p.254: Invisibility lasts up to 1 hour, and the invisible condition ends with it', () => {
    const t = new Sim(BARD);
    t.do({ type: 'cast', spell: 'Invisibility', target: 'self' });
    t.do({ type: 'advance', seconds: HOUR - 1 });
    expect(hasCondition(t.s, 'invisible')).toBe(true);
    t.do({ type: 'advance', seconds: 1 });
    expect(t.s.conc).toBeNull();
    expect(hasCondition(t.s, 'invisible')).toBe(false);
  });

  it('PHB p.231: Detect Magic lasts up to 10 minutes', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'cast', spell: 'Detect Magic' });
    t.do({ type: 'advance', seconds: 10 * MINUTE - 1 });
    expect(t.s.conc?.spell).toBe('Detect Magic');
    t.do({ type: 'advance', seconds: 1 });
    expect(t.s.conc).toBeNull();
  });

  it('PHB p.201: a ritual’s duration starts when the 10-minute casting finishes', () => {
    const t = new Sim(ARTIFICER);
    const start = t.s.clock.now;
    t.do({ type: 'cast', spell: 'Detect Magic', ritual: true });
    expect(t.s.clock.now).toBe(start + 10 * MINUTE);
    expect(t.s.conc?.endsAt).toBe(start + 20 * MINUTE);
  });

  it('PHB p.250: Heroism (1 minute) runs out after 60 s of game time', () => {
    const t = new Sim(BARD);
    t.do({ type: 'cast', spell: 'Heroism' });
    t.do({ type: 'advance', seconds: MINUTE });
    expect(t.s.conc).toBeNull();
  });
});
