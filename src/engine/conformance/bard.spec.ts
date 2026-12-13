/**
 * Rules conformance: Bard and College of Glamour features (PHB pp. 51–54, XGtE p.14),
 * plus Bard's consumables and the sanity house rule.
 */
import { BARD } from '../characters';
import { Sim } from '../testing/helpers';

const give = (target = 'Artificer') => ({ type: 'useResource', resource: 'inspiration', use: 'give', target }) as const;
const mantle = (includeSelf = true) => ({ type: 'useResource', resource: 'inspiration', use: 'mantle', includeSelf }) as const;

describe('Bardic Inspiration (PHB p.53)', () => {
  it('giving inspiration takes a bonus action', () => {
    const t = new Sim(BARD).fight();
    t.do(give());
    expect(t.s.combat!.bonus).toBe(true);
    expect(t.s.combat!.action).toBe(false);
  });

  it('each use spends one of CHA mod (4) uses', () => {
    const t = new Sim(BARD);
    t.do(give());
    expect(t.s.resources['inspiration']).toBe(3);
  });

  it('with all four used, no more until a rest', () => {
    const t = new Sim(BARD);
    for (let i = 0; i < 4; i++) t.do(give(`ally ${i}`));
    t.refuse(give());
  });

  it('PHB p.54 Font of Inspiration: all uses return on a short rest', () => {
    const t = new Sim(BARD);
    for (let i = 0; i < 4; i++) t.do(give(`ally ${i}`));
    t.do({ type: 'shortRest' });
    t.do(give());
  });

  it('the die given is a d8 at level 5', () => {
    expect(BARD.resources.find(r => r.id === 'inspiration')!.die).toBe('d8');
  });
});

describe('Mantle of Inspiration (XGtE p.14)', () => {
  it('expends one use of Bardic Inspiration', () => {
    const t = new Sim(BARD);
    t.do(mantle());
    expect(t.s.resources['inspiration']).toBe(3);
  });

  it('takes a bonus action', () => {
    const t = new Sim(BARD).fight();
    t.do(mantle());
    expect(t.s.combat!.bonus).toBe(true);
  });

  it('shares the bonus action with Bardic Inspiration: not both in one turn', () => {
    const t = new Sim(BARD).fight();
    t.do(give());
    t.refuse(mantle());
  });

  it('grants 8 temporary hit points at bard level 5', () => {
    const t = new Sim(BARD);
    t.do(mantle(true));
    expect(t.s.temp).toBe(8);
  });

  it('PHB p.198: the temporary HP don’t stack with a higher amount already held', () => {
    const t = new Sim(BARD);
    t.do({ type: 'gainTemp', amount: 10 });
    t.do(mantle(true));
    expect(t.s.temp).toBe(10);
  });

  it('PHB p.198: they replace a lower amount', () => {
    const t = new Sim(BARD);
    t.do({ type: 'gainTemp', amount: 3 });
    t.do(mantle(true));
    expect(t.s.temp).toBe(8);
  });

  it('Bard gains nothing when not among the chosen creatures', () => {
    const t = new Sim(BARD);
    t.do(mantle(false));
    expect(t.s.temp).toBe(0);
  });

  it('can’t be used without a Bardic Inspiration use left', () => {
    const t = new Sim(BARD);
    t.do({ type: 'editResource', resource: 'inspiration', value: 0 });
    t.refuse(mantle());
  });
});

describe('Enthralling Performance (XGtE p.14)', () => {
  const perform = { type: 'useResource', resource: 'enthral', use: 'perform' } as const;

  it('once used, it can’t be used again until a short or long rest', () => {
    const t = new Sim(BARD);
    t.do(perform);
    t.refuse(perform);
    t.do({ type: 'shortRest' });
    t.do(perform);
  });

  it('it doesn’t spend Bardic Inspiration', () => {
    const t = new Sim(BARD);
    t.do(perform);
    expect(t.s.resources['inspiration']).toBe(4);
  });
});

describe('Bard’s consumables', () => {
  it('DMG p.188 / PHB p.153: drinking a potion takes an action and uses one potion', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'useResource', resource: 'potion', use: 'drink' });
    expect(t.s.combat!.action).toBe(true);
    expect(t.s.resources['potion']).toBe(3);
  });

  it('PHB p.151: a healer’s kit stabilises with an action and uses one of 10 uses', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'combatAction', kind: 'stabilize-other', text: 'Artificer', useKit: true });
    expect(t.s.combat!.action).toBe(true);
    expect(t.s.resources['kit']).toBe(9);
  });

  it('PHB p.151: a kit with no uses left can’t stabilise', () => {
    const t = new Sim(BARD);
    t.do({ type: 'editResource', resource: 'kit', value: 0 });
    t.refuse({ type: 'combatAction', kind: 'stabilize-other', text: 'Artificer', useKit: true });
  });
});

describe('house rule: sanity (5 + WIS mod)', () => {
  it('starts full at 6', () => expect(new Sim(BARD).s.sanity).toBe(6));

  it('is kept between 0 and 6', () => {
    const t = new Sim(BARD);
    t.do({ type: 'setSanity', value: 9 });
    expect(t.s.sanity).toBe(6);
    t.do({ type: 'setSanity', value: -3 });
    expect(t.s.sanity).toBe(0);
  });
});
