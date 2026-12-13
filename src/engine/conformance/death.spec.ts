/**
 * Rules conformance: damage, healing, temporary hit points, dropping to 0 HP,
 * death saving throws and massive damage (PHB pp. 196–198).
 */
import { HOUR, MINUTE } from '../core';
import { ARTIFICER, BARD } from '../characters';
import { hasCondition, hpMax, incapacitated, isDead } from '../derive';
import { Sim, faces } from '../testing/helpers';

/** Bard has 38 HP; drop him to exactly 0. */
const downed = () => { const t = new Sim(BARD); t.do({ type: 'damage', amount: 38 }); return t; };

describe('damage and healing', () => {
  it('PHB p.196: damage reduces current hit points', () => {
    const t = new Sim(BARD);
    t.do({ type: 'damage', amount: 10 });
    expect(t.s.hp).toBe(28);
  });

  it('PHB p.198: temporary HP are lost first, leftover damage carries over to hit points', () => {
    const t = new Sim(BARD);
    t.do({ type: 'gainTemp', amount: 8 });
    t.do({ type: 'damage', amount: 5 });
    expect(t.s.temp).toBe(3);
    expect(t.s.hp).toBe(38);
    t.do({ type: 'damage', amount: 10 });
    expect(t.s.temp).toBe(0);
    expect(t.s.hp).toBe(31);
  });

  it('PHB p.198: temporary HP don’t stack — keep the higher of the two (lower doesn’t replace)', () => {
    const t = new Sim(BARD);
    t.do({ type: 'gainTemp', amount: 8 });
    t.do({ type: 'gainTemp', amount: 5 });
    expect(t.s.temp).toBe(8);
  });

  it('PHB p.198: temporary HP don’t stack — a higher amount replaces, not adds', () => {
    const t = new Sim(BARD);
    t.do({ type: 'gainTemp', amount: 5 });
    t.do({ type: 'gainTemp', amount: 8 });
    expect(t.s.temp).toBe(8);
  });

  it('PHB p.198: healing can’t restore temporary hit points', () => {
    const t = new Sim(BARD);
    t.do({ type: 'gainTemp', amount: 8 });
    t.do({ type: 'damage', amount: 6 });
    t.do({ type: 'heal', amount: 10 });
    expect(t.s.temp).toBe(2);
    expect(t.s.hp).toBe(38);
  });

  it('PHB p.197: healing can’t raise hit points above the maximum', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'damage', amount: 9 });
    t.do({ type: 'heal', amount: 20 });
    expect(t.s.hp).toBe(59);
  });

  it('PHB p.197: damage can’t take hit points below 0', () => {
    const t = new Sim(BARD);
    t.do({ type: 'damage', amount: 50 });
    expect(t.s.hp).toBe(0);
    expect(isDead(t.s)).toBe(false);
  });

  it('PHB p.197: at 0 HP you fall unconscious', () => {
    const t = downed();
    expect(hasCondition(t.s, 'unconscious')).toBe(true);
    expect(incapacitated(t.s)).toBe(true);
  });

  it('PHB p.292 Unconscious: you drop what you’re holding and fall prone', () => {
    const t = downed();
    expect(hasCondition(t.s, 'prone')).toBe(true);
    expect(t.s.hands).toEqual({ left: null, right: null });
  });

  it('PHB p.146/p.292: a worn (donned) shield isn’t dropped; the held wand is', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'damage', amount: 59 });
    expect(t.s.hands.left).toBe('shield');
    expect(t.s.hands.right).toBeNull();
  });

  it('PHB p.203: dropping to 0 HP ends concentration', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'cast', spell: 'Faerie Fire' });
    t.do({ type: 'damage', amount: 59 });
    expect(t.s.conc).toBeNull();
    expect(t.s.concSaves).toEqual([]);
  });

  it('PHB p.198: receiving temporary HP at 0 HP doesn’t restore consciousness', () => {
    const t = downed();
    t.do({ type: 'gainTemp', amount: 8 });
    expect(t.s.hp).toBe(0);
    expect(hasCondition(t.s, 'unconscious')).toBe(true);
  });

  it('PHB p.198: temporary HP still absorb damage directed at you while at 0 HP', () => {
    const t = downed();
    t.do({ type: 'gainTemp', amount: 8 });
    t.do({ type: 'damage', amount: 5 });
    expect(t.s.temp).toBe(3);
  });

  // Ambiguous: PHB p.198 says temp HP at 0 "can still absorb damage", which suggests
  // fully absorbed damage causes no death-save failure; but Sage Advice treats damage
  // to temp HP as damage taken (e.g. for concentration). Left to the DM.
  it.skip('PHB p.198 (ambiguous): damage fully absorbed by temp HP at 0 HP causes no death save failure', () => {
    const t = downed();
    t.do({ type: 'gainTemp', amount: 8 });
    t.do({ type: 'damage', amount: 5 });
    expect(t.s.death.f).toBe(0);
  });

  it('PHB p.197: any healing at 0 HP restores consciousness (still prone)', () => {
    const t = downed();
    t.do({ type: 'heal', amount: 4 });
    expect(t.s.hp).toBe(4);
    expect(hasCondition(t.s, 'unconscious')).toBe(false);
    expect(hasCondition(t.s, 'prone')).toBe(true);
    expect(incapacitated(t.s)).toBe(false);
  });

  it('PHB p.197: regaining hit points resets death saving throws to zero', () => {
    const t = downed();
    t.do({ type: 'deathSave', natural: 15 });
    t.do({ type: 'deathSave', natural: 4 });
    t.do({ type: 'heal', amount: 3 });
    expect(t.s.death).toMatchObject({ s: 0, f: 0, stable: false, dead: false });
    t.do({ type: 'damage', amount: 3 });
    expect(t.s.death).toMatchObject({ s: 0, f: 0 });
  });

  it('PHB p.197: a dead creature can’t be healed by ordinary healing', () => {
    const t = downed();
    t.do({ type: 'damage', amount: 1 });
    t.do({ type: 'damage', amount: 1 });
    t.do({ type: 'damage', amount: 1 });
    expect(isDead(t.s)).toBe(true);
    t.refuse({ type: 'heal', amount: 10 });
  });
});

describe('massive damage', () => {
  it('PHB p.197: leftover damage after reaching 0 that equals the HP max kills outright (38 HP, 76 damage)', () => {
    const t = new Sim(BARD);
    t.do({ type: 'damage', amount: 76 });
    expect(isDead(t.s)).toBe(true);
  });

  it('PHB p.197: leftover damage one short of the HP max only knocks you out (75 damage)', () => {
    const t = new Sim(BARD);
    t.do({ type: 'damage', amount: 75 });
    expect(isDead(t.s)).toBe(false);
    expect(t.s.hp).toBe(0);
    expect(hasCondition(t.s, 'unconscious')).toBe(true);
  });

  it('PHB p.197: the leftover is measured from current HP, not maximum (Bard at 10 HP, 48 damage)', () => {
    const t = new Sim(BARD);
    t.do({ type: 'damage', amount: 28 });
    t.do({ type: 'damage', amount: 48 });
    expect(isDead(t.s)).toBe(true);
  });

  it('PHB p.197–198: temporary HP soak first; only the rest counts toward massive damage', () => {
    const t = new Sim(BARD);
    t.do({ type: 'gainTemp', amount: 10 });
    t.do({ type: 'damage', amount: 85 });
    expect(isDead(t.s)).toBe(false);
    const u = new Sim(BARD);
    u.do({ type: 'gainTemp', amount: 10 });
    u.do({ type: 'damage', amount: 86 });
    expect(isDead(u.s)).toBe(true);
  });

  it('PHB p.197: at 0 HP, damage equal to the HP maximum is instant death', () => {
    const t = downed();
    t.do({ type: 'damage', amount: 38 });
    expect(isDead(t.s)).toBe(true);
  });

  it('PHB p.197: at 0 HP, damage below the HP maximum is a death save failure, not death', () => {
    const t = downed();
    t.do({ type: 'damage', amount: 37 });
    expect(isDead(t.s)).toBe(false);
    expect(t.s.death.f).toBe(1);
  });
});

describe('death saving throws', () => {
  it('PHB p.197: dropping to 0 HP starts with no successes or failures', () => {
    expect(downed().s.death).toMatchObject({ s: 0, f: 0, stable: false, dead: false });
  });

  it('PHB p.197: 10 or higher is a success', () => {
    const t = downed();
    t.do({ type: 'deathSave', natural: 10 });
    expect(t.s.death).toMatchObject({ s: 1, f: 0 });
  });

  it('PHB p.197: 9 or lower is a failure (Artificer, no save bonus)', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'damage', amount: 59 });
    t.do({ type: 'deathSave', natural: 9 });
    expect(t.s.death).toMatchObject({ s: 0, f: 1 });
  });

  it('PHB p.197 + DMG p.159: a death save is a saving throw, so Cloak of Protection’s +1 turns a 9 into a success', () => {
    const t = downed();
    t.do({ type: 'deathSave', natural: 9 });
    expect(t.s.death).toMatchObject({ s: 1, f: 0 });
  });

  it('PHB p.197: a natural 1 is two failures even with a save bonus', () => {
    const t = downed();
    t.do({ type: 'deathSave', natural: 1 });
    expect(t.s.death).toMatchObject({ s: 0, f: 2 });
  });

  it('PHB p.197: only a natural 20 regains 1 HP — 19 + 1 is just a success', () => {
    const t = downed();
    t.do({ type: 'deathSave', natural: 19 });
    expect(t.s.hp).toBe(0);
    expect(t.s.death.s).toBe(1);
  });

  it('PHB p.197: a natural 1 counts as two failures', () => {
    const t = downed();
    t.do({ type: 'deathSave', natural: 1 });
    expect(t.s.death.f).toBe(2);
  });

  it('PHB p.197: a natural 20 regains 1 hit point (conscious again)', () => {
    const t = downed();
    t.do({ type: 'deathSave', natural: 4 });
    t.do({ type: 'deathSave', natural: 20 });
    expect(t.s.hp).toBe(1);
    expect(t.s.death).toMatchObject({ s: 0, f: 0, stable: false });
    expect(hasCondition(t.s, 'unconscious')).toBe(false);
  });

  it('PHB p.197: the third failure kills', () => {
    const t = downed();
    t.do({ type: 'deathSave', natural: 2 });
    t.do({ type: 'deathSave', natural: 1 });
    expect(isDead(t.s)).toBe(true);
  });

  it('PHB p.197: successes and failures needn’t be consecutive', () => {
    const t = downed();
    t.do({ type: 'deathSave', natural: 12 });
    t.do({ type: 'deathSave', natural: 5 });
    t.do({ type: 'deathSave', natural: 13 });
    t.do({ type: 'deathSave', natural: 6 });
    expect(t.s.death).toMatchObject({ s: 2, f: 2, dead: false });
  });

  it('PHB p.197: the third success makes you stable, and a stable creature makes no more death saves', () => {
    const t = downed();
    t.rng = faces({ sides: 4, face: 2 });
    for (const d of [10, 14, 19]) t.do({ type: 'deathSave', natural: d });
    expect(t.s.death.stable).toBe(true);
    expect(t.s.hp).toBe(0);
    t.refuse({ type: 'deathSave', natural: 15 });
  });

  it('PHB p.197: a stable creature is still unconscious at 0 HP', () => {
    const t = downed();
    t.do({ type: 'stabilized' });
    expect(hasCondition(t.s, 'unconscious')).toBe(true);
    expect(incapacitated(t.s)).toBe(true);
  });

  it('PHB p.198: a stable creature regains 1 HP after 1d4 hours (rolled 3 → not at 2 h 59 min, yes at 3 h)', () => {
    const t = downed();
    t.rng = faces({ sides: 4, face: 3 });
    t.do({ type: 'stabilized' });
    t.do({ type: 'advance', seconds: 3 * HOUR - MINUTE });
    expect(t.s.hp).toBe(0);
    t.do({ type: 'advance', seconds: MINUTE });
    expect(t.s.hp).toBe(1);
    expect(hasCondition(t.s, 'unconscious')).toBe(false);
  });

  it('PHB p.198: three death-save successes also lead to waking after 1d4 hours (rolled 1)', () => {
    const t = downed();
    t.rng = faces({ sides: 4, face: 1 });
    for (const d of [11, 11, 11]) t.do({ type: 'deathSave', natural: d });
    t.do({ type: 'advance', seconds: HOUR });
    expect(t.s.hp).toBe(1);
  });

  it('PHB p.197: damage at 0 HP is a death save failure', () => {
    const t = downed();
    t.do({ type: 'damage', amount: 3 });
    expect(t.s.death.f).toBe(1);
  });

  it('PHB p.197: a critical hit at 0 HP causes two failures', () => {
    const t = downed();
    t.do({ type: 'damage', amount: 3, crit: true });
    expect(t.s.death.f).toBe(2);
  });

  it('PHB p.197: damage at 0 HP can be the third failure', () => {
    const t = downed();
    t.do({ type: 'deathSave', natural: 1 });
    t.do({ type: 'damage', amount: 2 });
    expect(isDead(t.s)).toBe(true);
  });

  it('PHB p.198: damage to a stable creature makes it start dying again (death saves resume)', () => {
    const t = downed();
    t.do({ type: 'stabilized' });
    t.do({ type: 'damage', amount: 2 });
    expect(t.s.death.stable).toBe(false);
    expect(t.s.death.f).toBe(1);
    t.do({ type: 'deathSave', natural: 12 });
    expect(t.s.death.s).toBe(1);
  });

  it('PHB p.198: a stable creature that is damaged no longer wakes up on its own', () => {
    const t = downed();
    t.rng = faces({ sides: 4, face: 1 });
    t.do({ type: 'stabilized' });
    t.do({ type: 'damage', amount: 2 });
    t.do({ type: 'advance', seconds: 5 * HOUR });
    expect(t.s.hp).toBe(0);
  });

  it('PHB p.197: death saves only happen at 0 HP', () => {
    expect(new Sim(BARD).refuse({ type: 'deathSave', natural: 12 })).toBeTruthy();
  });

  it('PHB p.197: a death save is a plain d20 (1–20)', () => {
    const t = downed();
    t.refuse({ type: 'deathSave', natural: 0 });
    t.refuse({ type: 'deathSave', natural: 21 });
  });

  it('PHB p.291: exhaustion level 6 is death', () => {
    const t = new Sim(BARD);
    t.do({ type: 'setExhaustion', level: 6 });
    expect(isDead(t.s)).toBe(true);
  });

  it('PHB p.291: exhaustion level 4 halves the HP maximum and current HP can’t exceed it', () => {
    const t = new Sim(BARD);
    t.do({ type: 'setExhaustion', level: 4 });
    expect(hpMax(BARD, t.s)).toBe(19);
    expect(t.s.hp).toBe(19);
    t.do({ type: 'heal', amount: 10 });
    expect(t.s.hp).toBe(19);
  });

  it('PHB p.291 + p.197: massive damage is measured against the (halved) HP maximum', () => {
    const t = new Sim(BARD);
    t.do({ type: 'setExhaustion', level: 4 });
    t.do({ type: 'damage', amount: 38 });
    expect(isDead(t.s)).toBe(true);
  });
});
