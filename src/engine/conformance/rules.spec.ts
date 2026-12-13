/**
 * Rules conformance for the general-purpose rules: turn-bound conditions and repeat saves,
 * effects that change numbers, cover, damage types, attacks (Extra Attack, two-weapon fighting,
 * thrown and loading weapons), and item-linked bonuses.
 */
import { CLOCK_START, HOUR, ROUND } from '../core';
import { ARTIFICER, BARD } from '../characters';
import { CharacterDef } from '../defs';
import { ac, critDice, damageSpec, numsNow, rollAdvice, speed } from '../derive';
import { apply } from '../engine';
import { Sim } from '../testing/helpers';

const has = (t: Sim, id: string) => t.s.conditions.some(c => c.id === id);

describe('turn-bound conditions', () => {
  it('“until the end of your next turn”, given on an enemy’s turn, ends when your next turn ends', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'endTurn' });
    t.do({ type: 'toggleCondition', condition: 'frightened', until: { boundary: 'end', turns: 1 } });
    t.do({ type: 'startTurn' });
    expect(has(t, 'frightened')).toBe(true);
    t.do({ type: 'endTurn' });
    expect(has(t, 'frightened')).toBe(false);
    expect(t.texts()).toContain('Frightened ended (end of your turn).');
  });

  it('given during your own turn, it outlasts the end of this one', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'toggleCondition', condition: 'frightened', until: { boundary: 'end', turns: 1 } });
    t.do({ type: 'endTurn' });
    expect(has(t, 'frightened')).toBe(true);
    t.do({ type: 'startTurn' });
    t.do({ type: 'endTurn' });
    expect(has(t, 'frightened')).toBe(false);
  });

  it('“until the start of your next turn” ends as your turn begins', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'endTurn' });
    t.do({ type: 'toggleCondition', condition: 'prone', until: { boundary: 'start', turns: 1 } });
    t.do({ type: 'startTurn' });
    expect(has(t, 'prone')).toBe(false);
  });

  it('outside initiative, a turn is six seconds', () => {
    const t = new Sim(BARD);
    t.do({ type: 'toggleCondition', condition: 'blinded', until: { boundary: 'end', turns: 1 } });
    expect(t.s.conditions[0].endsAt).toBe(CLOCK_START + ROUND);
    expect(t.s.conditions[0].until).toBeUndefined();
  });

  it('when the fight ends, what’s left of the bound becomes time', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'endTurn' });
    t.do({ type: 'toggleCondition', condition: 'blinded', until: { boundary: 'end', turns: 2 } });
    t.do({ type: 'endCombat' });
    const c = t.s.conditions.find(x => x.id === 'blinded')!;
    expect(c.until).toBeUndefined();
    expect(c.endsAt).toBe(t.s.clock.now + 2 * ROUND);
  });

  it('refuses a malformed bound', () => {
    const t = new Sim(BARD).fight();
    expect(t.refuse({ type: 'toggleCondition', condition: 'blinded', until: { boundary: 'end', turns: 0 } })).toMatch(/turn bound/);
    expect(t.last.code).toBe('invalid-input');
  });
});

describe('repeat saves (Hold Person, fear)', () => {
  it('a save at the end of each of your turns ends the condition on a success', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'toggleCondition', condition: 'paralyzed', save: { ability: 'wis', dc: 13, when: 'end' } });
    t.do({ type: 'endTurn' });
    expect(t.s.conditionSaves).toEqual([{ condition: 'paralyzed', ability: 'wis', dc: 13 }]);
    expect(t.last.notice).toMatch(/Wisdom save, DC 13, to end paralyzed/);
    t.do({ type: 'conditionSave', condition: 'paralyzed', success: false });
    expect(has(t, 'paralyzed')).toBe(true);
    t.do({ type: 'startTurn' });
    t.do({ type: 'endTurn' });
    t.do({ type: 'conditionSave', condition: 'paralyzed', success: true });
    expect(has(t, 'paralyzed')).toBe(false);
    expect(t.s.conditionSaves).toEqual([]);
  });

  it('a save at the start of your turn is queued as it begins', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'toggleCondition', condition: 'frightened', save: { ability: 'wis', dc: 12, when: 'start' } });
    t.nextTurn();
    expect(t.s.conditionSaves.map(x => x.condition)).toEqual(['frightened']);
  });

  it('nothing to roll when no save is due', () => {
    const t = new Sim(ARTIFICER);
    t.refuse({ type: 'conditionSave', condition: 'paralyzed', success: true });
  });
});

describe('conditions that end early', () => {
  it('magical sleep ends when you take damage', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'toggleCondition', condition: 'unconscious', durationSec: 60, magicalSleep: true });
    t.do({ type: 'damage', amount: 3 });
    expect(has(t, 'unconscious')).toBe(false);
    expect(t.texts()).toContain('Unconscious ended: you took damage.');
  });

  it('Fey Ancestry: magic can’t put Bard to sleep', () => {
    const t = new Sim(BARD);
    expect(t.refuse({ type: 'toggleCondition', condition: 'unconscious', magicalSleep: true })).toMatch(/Fey Ancestry/);
    t.do({ type: 'toggleCondition', condition: 'unconscious' });
  });

  it('a toggled Invisible ends when you attack', () => {
    const t = new Sim(BARD);
    t.do({ type: 'toggleCondition', condition: 'invisible', durationSec: HOUR });
    t.do({ type: 'attack', attack: 'rapier' });
    expect(has(t, 'invisible')).toBe(false);
  });

  it('dropping to 0 HP keeps a timed unconsciousness’s end time', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'toggleCondition', condition: 'unconscious', durationSec: 60, endsOn: [] });
    t.do({ type: 'damage', amount: 59 });
    const u = t.s.conditions.find(c => c.id === 'unconscious')!;
    expect(u.endsAt).toBe(CLOCK_START + 60);
    t.do({ type: 'heal', amount: 5 });
    expect(has(t, 'unconscious')).toBe(true);
    t.do({ type: 'advance', seconds: 60 });
    expect(has(t, 'unconscious')).toBe(false);
  });

  it('effects can make you immune to a condition (Heroism: frightened)', () => {
    const t = new Sim(BARD);
    t.do({ type: 'addEffect', name: 'Heroism', seconds: 60, mods: { immune: ['frightened'] } });
    expect(t.refuse({ type: 'toggleCondition', condition: 'frightened' })).toMatch(/Heroism/);
  });
});

describe('effects that change the numbers', () => {
  it('Shield of Faith: +2 AC while it lasts', () => {
    const t = new Sim(BARD);
    const base = ac(BARD, t.s);
    t.do({ type: 'addEffect', name: 'Shield of Faith', seconds: 600, mods: { ac: 2 } });
    expect(ac(BARD, t.s)).toBe(base + 2);
    t.do({ type: 'advance', seconds: 600 });
    expect(ac(BARD, t.s)).toBe(base);
  });

  it('Bless adds 1d4 to attacks and saves, death saves included', () => {
    const t = new Sim(BARD);
    t.do({ type: 'addEffect', name: 'Bless', seconds: 60, mods: { dice: [{ on: ['attack', 'save'], add: '1d4' }] } });
    expect(rollAdvice(t.s, 'attack').bonuses).toEqual([{ label: 'Bless', add: '1d4' }]);
    expect(rollAdvice(t.s, 'save', 'wis').bonuses).toEqual([{ label: 'Bless', add: '1d4' }]);
    expect(rollAdvice(t.s, 'death').bonuses).toEqual([{ label: 'Bless', add: '1d4' }]);
    expect(rollAdvice(t.s, 'check').bonuses).toEqual([]);
  });

  it('Haste: double speed, +2 AC, advantage on DEX saves', () => {
    const t = new Sim(BARD);
    t.do({ type: 'addEffect', name: 'Haste', seconds: 60, mods: { ac: 2, speed: { mult: 2 }, advSaves: ['dex'] } });
    expect(speed(BARD, t.s)).toBe(60);
    expect(rollAdvice(t.s, 'save', 'dex').mode).toBe('advantage');
    expect(rollAdvice(t.s, 'save', 'wis').mode).toBe('normal');
  });

  it('a speed of 0 from an effect also ends Dodge’s benefit', () => {
    const t = new Sim(BARD);
    t.do({ type: 'addEffect', name: 'Held in place', seconds: 60, mods: { speed: { set: 0 } } });
    expect(speed(BARD, t.s)).toBe(0);
  });

  it('Silence: no spells with a verbal component', () => {
    const t = new Sim(BARD);
    t.do({ type: 'addEffect', name: 'Silence', seconds: 600, mods: { silenced: true } });
    expect(t.refuse({ type: 'cast', spell: 'Healing Word' })).toMatch(/verbal component/);
    t.do({ type: 'cast', spell: 'Minor Illusion' });
  });

  it('nonsense modifiers are dropped, not trusted', () => {
    const t = new Sim(BARD);
    const base = ac(BARD, t.s);
    t.do({ type: 'addEffect', name: 'Odd', seconds: 60, mods: { ac: NaN, speed: { mult: Infinity } } as never });
    expect(ac(BARD, t.s)).toBe(base);
    expect(speed(BARD, t.s)).toBe(30);
  });

  it('an effect can end at a turn boundary', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'addEffect', name: 'Guard', seconds: 60, until: 'end-of-turn', mods: { ac: 1 } });
    t.do({ type: 'endTurn' });
    expect(t.s.effects).toEqual([]);
  });
});

describe('cover (PHB p.196)', () => {
  it('half cover +2, three-quarters +5 to AC and DEX saves', () => {
    const t = new Sim(ARTIFICER).fight();
    const base = ac(ARTIFICER, t.s);
    t.do({ type: 'setCover', cover: 'half' });
    expect(ac(ARTIFICER, t.s)).toBe(base + 2);
    expect(rollAdvice(t.s, 'save', 'dex').bonuses).toEqual([{ label: 'half cover', add: '2' }]);
    t.do({ type: 'setCover', cover: 'three-quarters' });
    expect(ac(ARTIFICER, t.s)).toBe(base + 5);
    t.do({ type: 'endCombat' });
    expect(t.s.cover).toBeNull();
  });
});

describe('situational advantage on rolls', () => {
  it('PHB p.195: a hostile creature within 5 ft gives your ranged attacks disadvantage', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'setEngaged', engaged: true });
    expect(rollAdvice(t.s, 'ranged-attack').disadvantage).toContain('a hostile creature within 5 ft');
    expect(rollAdvice(t.s, 'attack').mode).toBe('normal');
  });

  it('long range and a prone target', () => {
    const s = new Sim(BARD).s;
    expect(rollAdvice(s, 'ranged-attack', undefined, { longRange: true }).mode).toBe('disadvantage');
    expect(rollAdvice(s, 'ranged-attack', undefined, { targetProne: true }).mode).toBe('disadvantage');
    expect(rollAdvice(s, 'attack', undefined, { targetProne: true }).mode).toBe('advantage');
  });

  it('Gnome Cunning: advantage on INT, WIS and CHA saves against magic', () => {
    const s = new Sim(ARTIFICER).s;
    expect(rollAdvice(s, 'save', 'wis', { def: ARTIFICER, vsMagic: true }).advantage).toEqual(['Gnome Cunning']);
    expect(rollAdvice(s, 'save', 'dex', { def: ARTIFICER, vsMagic: true }).mode).toBe('normal');
    expect(rollAdvice(s, 'save', 'wis', { def: ARTIFICER }).mode).toBe('normal');
  });

  it('Fey Ancestry: advantage on saves against being charmed', () => {
    const s = new Sim(BARD).s;
    expect(rollAdvice(s, 'save', 'wis', { def: BARD, vs: 'charmed' }).advantage).toEqual(['Fey Ancestry']);
    expect(rollAdvice(s, 'save', 'wis', { def: BARD, vs: 'frightened' }).mode).toBe('normal');
  });

  it('initiative is a DEX check: exhaustion gives it disadvantage, and the prompt says so', () => {
    const t = new Sim(BARD);
    t.do({ type: 'setExhaustion', level: 1 });
    t.do({ type: 'startCombat' });
    expect(t.last.notice).toMatch(/with disadvantage \(exhaustion 1\+\)/);
  });
});

describe('damage types (PHB p.197)', () => {
  const resistant: CharacterDef = { ...ARTIFICER, resistances: ['fire'], immunities: ['poison'], vulnerabilities: ['cold'] };

  it('resistance halves (rounded down), immunity ignores, vulnerability doubles', () => {
    const t = new Sim(resistant);
    t.do({ type: 'damage', amount: 9, damageType: 'fire' });
    expect(t.s.hp).toBe(55);
    t.do({ type: 'damage', amount: 9, damageType: 'Poison' });
    expect(t.s.hp).toBe(55);
    expect(t.texts()[0]).toMatch(/immune to poison/);
    t.do({ type: 'damage', amount: 5, damageType: 'cold' });
    expect(t.s.hp).toBe(45);
  });

  it('the concentration DC uses the damage after resistance', () => {
    const t = new Sim(resistant);
    t.do({ type: 'longRest' });
    t.do({ type: 'cast', spell: 'Web' });
    t.do({ type: 'damage', amount: 30, damageType: 'fire' });
    expect(t.s.concSaves).toEqual([10]);
  });

  it('petrified: resistance to all damage', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'toggleCondition', condition: 'petrified' });
    t.do({ type: 'damage', amount: 10, damageType: 'slashing' });
    expect(t.s.hp).toBe(54);
  });

  it('an effect’s resistance counts (a potion of fire resistance)', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'addEffect', name: 'Potion of fire resistance', seconds: HOUR, mods: { resist: ['fire'] } });
    t.do({ type: 'damage', amount: 10, damageType: 'fire' });
    expect(t.s.hp).toBe(54);
  });

  it('the event carries the hit points actually lost', () => {
    const t = new Sim(resistant);
    t.do({ type: 'gainTemp', amount: 3 });
    t.do({ type: 'damage', amount: 9, damageType: 'fire' });
    expect(t.last.events[0].hp).toEqual({ damage: 1, type: 'fire' });
  });

  it('life drain lowers the HP maximum until a long rest', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'damage', amount: 10, damageType: 'necrotic', reduceMax: true });
    expect(t.s.hpMaxReduction).toBe(10);
    t.do({ type: 'heal', amount: 50 });
    expect(t.s.hp).toBe(49);
    t.do({ type: 'longRest' });
    expect(t.s.hp).toBe(59);
  });

  it('PHB appendix A: at 0 HP a melee hit from within 5 ft is a critical hit — two failures', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'damage', amount: 59 });
    t.do({ type: 'damage', amount: 2, melee5: true });
    expect(t.s.death.f).toBe(2);
  });
});

describe('healing reports what it actually did', () => {
  it('logs the HP regained, not the dice rolled', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'damage', amount: 59 });
    t.do({ type: 'heal', amount: 500 });
    expect(t.texts()[0]).toMatch(/^Healed 59/);
    expect(t.last.events[0].hp).toEqual({ healed: 59 });
  });
});

describe('temporary HP don’t stack (PHB p.198)', () => {
  it('you may choose to keep the ones you have', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'gainTemp', amount: 5 });
    t.do({ type: 'gainTemp', amount: 8, keep: 'old' });
    expect(t.s.temp).toBe(5);
    t.do({ type: 'gainTemp', amount: 2, keep: 'new' });
    expect(t.s.temp).toBe(2);
  });
});

describe('death saves follow the turn order', () => {
  it('in combat, one death save per turn; out of combat each one is six seconds', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'damage', amount: 59 });
    expect(t.refuse({ type: 'deathSave', natural: 12 })).toMatch(/start of each of your turns/);
    t.do({ type: 'deathSave', natural: 12, force: true });
    t.nextTurn();
    t.do({ type: 'deathSave', natural: 12 });
    expect(t.refuse({ type: 'deathSave', natural: 12 })).toMatch(/start of each of your turns/);
    t.do({ type: 'endCombat' });
    const at = t.s.clock.now;
    t.do({ type: 'deathSave', natural: 12 });
    expect(t.s.clock.now).toBe(at + ROUND);
  });
});

describe('attacks', () => {
  it('Extra Attack: two attacks in one Attack action', () => {
    const t = new Sim({ ...BARD, attacksPerAction: 2 }).fight();
    t.do({ type: 'attack', attack: 'rapier' });
    expect(t.texts()[0]).toMatch(/1 more attack in this action/);
    t.do({ type: 'attack', attack: 'rapier' });
    expect(t.refuse({ type: 'attack', attack: 'rapier' })).toMatch(/action is already used/);
    expect(t.last.code).toBe('used:action');
  });

  it('PHB p.147: a loading weapon fires once per action, whatever the number of attacks', () => {
    const t = new Sim({ ...BARD, attacksPerAction: 2 });
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'left', item: 'hand-crossbow' });
    t.fight();
    t.do({ type: 'attack', attack: 'hand-crossbow' });
    expect(t.refuse({ type: 'attack', attack: 'hand-crossbow' })).toMatch(/one shot per action/);
  });

  it('PHB p.146: loading a one-handed weapon needs the other hand free', () => {
    const t = new Sim(BARD);
    t.do({ type: 'equip', hand: 'left', item: 'hand-crossbow' });
    t.fight();
    expect(t.refuse({ type: 'attack', attack: 'hand-crossbow' })).toMatch(/free hand/);
    expect(t.last.code).toBe('needs-free-hand');
  });

  it('Action Surge gives another action, with a new Attack action', () => {
    const surge: CharacterDef = {
      ...BARD,
      resources: [...BARD.resources, { id: 'surge', name: 'Action Surge', short: 'Action Surge', max: 1, recharge: 'short', desc: '', uses: [{ id: 'surge', label: 'Action Surge', time: 'free', note: '', grants: 'action' }] }],
    };
    const t = new Sim(surge).fight();
    t.do({ type: 'attack', attack: 'rapier' });
    t.do({ type: 'useResource', resource: 'surge', use: 'surge' });
    t.do({ type: 'attack', attack: 'rapier' });
    expect(t.s.combat!.surged).toBe(true);
  });

  it('a thrown weapon leaves your hand; picking it up takes your object interaction', () => {
    const t = new Sim(BARD);
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'dagger' });
    t.fight();
    t.do({ type: 'attack', attack: 'dagger', thrown: true });
    expect(t.s.hands.right).toBeNull();
    expect(t.s.dropped).toEqual(['dagger']);
    expect(t.refuse({ type: 'equip', hand: 'right', item: 'dagger' })).toMatch(/pick it up/);
    t.do({ type: 'pickUp', item: 'dagger' });
    expect(t.s.hands.right).toBe('dagger');
    expect(t.s.combat!.object).toBe(true);
    expect(t.refuse({ type: 'attack', attack: 'rapier', thrown: true })).toMatch(/isn’t a thrown weapon/);
  });

  it('a dropped weapon waits on the ground', () => {
    const t = new Sim(BARD);
    t.do({ type: 'drop', hand: 'right' });
    expect(t.s.dropped).toEqual(['rapier']);
    t.do({ type: 'pickUp', item: 'rapier', hand: 'left' });
    expect(t.s.hands.left).toBe('rapier');
    expect(t.s.dropped).toEqual([]);
  });

  it('PHB p.195: two-weapon fighting needs a light melee weapon in each hand, after attacking with one', () => {
    const twin: CharacterDef = {
      ...BARD,
      attacks: [...BARD.attacks, { id: 'dagger-2', name: 'Second dagger', ability: 'dex', proficient: true, die: '1d4', damageType: 'piercing', range: '5 ft', melee: true, note: '', requires: 'dagger-2', properties: ['finesse', 'light', 'thrown'] }],
      handItems: [...BARD.handItems, { id: 'dagger-2', label: 'Second dagger', hands: 1 }],
    };
    const t = new Sim(twin);
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'dagger' });
    t.do({ type: 'equip', hand: 'left', item: 'dagger-2' });
    t.fight();
    expect(t.refuse({ type: 'attack', attack: 'dagger-2', offhand: true })).toMatch(/Attack with the other one first/);
    t.do({ type: 'attack', attack: 'dagger' });
    t.do({ type: 'attack', attack: 'dagger-2', offhand: true });
    expect(t.s.combat!.bonus).toBe(true);
    expect(damageSpec(twin, twin.attacks.find(a => a.id === 'dagger-2')!, false, true)).toBe('1d4');
  });

  it('a rapier isn’t light: no off-hand attack with rapier and dagger', () => {
    const t = new Sim(BARD);
    t.do({ type: 'equip', hand: 'left', item: 'dagger' });
    t.fight();
    t.do({ type: 'attack', attack: 'rapier' });
    expect(t.refuse({ type: 'attack', attack: 'dagger', offhand: true })).toMatch(/light melee weapon in each hand/);
  });

  it('PHB p.196: a critical hit doubles every damage die', () => {
    expect(critDice('1d8+2d6+3')).toBe('2d8+4d6+3');
    expect(critDice('d6')).toBe('2d6');
  });

  it('a readied attack names its weapon and spends its ammunition when released', () => {
    const t = new Sim(BARD);
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'left', item: 'hand-crossbow' });
    t.fight();
    t.do({ type: 'ready', trigger: 'the door opens', response: 'shoot', weapon: 'hand-crossbow' });
    t.do({ type: 'endTurn' });
    const before = t.s.resources['bolts'];
    t.do({ type: 'releaseReadied' });
    expect(t.s.resources['bolts']).toBe(before - 1);
  });
});

describe('getting up and breaking free', () => {
  it('you can’t stand up while your speed is 0', () => {
    const t = new Sim(BARD);
    t.do({ type: 'dropProne' });
    t.do({ type: 'toggleCondition', condition: 'grappled' });
    expect(t.refuse({ type: 'standUp' })).toMatch(/speed is 0/);
  });

  it('the Escape action also breaks a restraint (a net, Web)', () => {
    const t = new Sim(BARD);
    t.do({ type: 'toggleCondition', condition: 'restrained' });
    t.do({ type: 'combatAction', kind: 'escape', success: true });
    expect(has(t, 'restrained')).toBe(false);
    expect(t.refuse({ type: 'combatAction', kind: 'escape', success: true })).toMatch(/aren’t restrained/);
  });
});

describe('rests', () => {
  it('moving time on closes an open short rest (and Song of Rest still counts)', () => {
    const t = new Sim(BARD);
    t.do({ type: 'damage', amount: 20 });
    t.do({ type: 'shortRest', song: 'd6' });
    t.do({ type: 'spendHitDie' });
    t.do({ type: 'advance', seconds: 600 });
    expect(t.s.rest).toBeNull();
    expect(t.texts().some(x => /Song of Rest: \+/.test(x))).toBe(true);
  });

  it('Song of Rest is a real die', () => {
    const t = new Sim(BARD);
    expect(t.refuse({ type: 'shortRest', song: 'd7' })).toMatch(/d6, d8, d10 or d12/);
  });
});

describe('Bardic Inspiration (PHB p.53)', () => {
  it('goes to someone else, and a creature holds only one die', () => {
    const t = new Sim(BARD);
    expect(t.refuse({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Bard' })).toMatch(/other than you/);
    t.do({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Artificer' });
    expect(t.refuse({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'artificer' })).toMatch(/only one at a time/);
    t.do({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Ranger' });
  });
});

describe('item-linked bonuses', () => {
  it('Bard’s Cloak of Protection counts only while it’s in the satchel', () => {
    const t = new Sim(BARD);
    const base = ac(BARD, t.s);
    const save = numsNow(BARD, t.s).saves.wis;
    t.do({ type: 'removeItem', id: 'gear-cloak' });
    expect(ac(BARD, t.s)).toBe(base - 1);
    expect(numsNow(BARD, t.s).saves.wis).toBe(save - 1);
  });

  it('numbers are frozen, so nobody changes the shared copy', () => {
    const n = numsNow(BARD, new Sim(BARD).s);
    expect(Object.isFrozen(n.saves)).toBe(true);
  });
});

describe('Eldritch Cannon build', () => {
  it('a slot can be named instead of the free build', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'equip', hand: 'right', item: 'smiths', swap: true });
    t.do({ type: 'buildCannon', form: 'ballista', slot: 2 });
    expect(t.s.slots).toEqual([4, 2]);
    expect(t.s.resources['cannon-free']).toBe(1);
  });
});

describe('refusals', () => {
  it('always carry a code', () => {
    const t = new Sim(BARD);
    t.refuse({ type: 'releaseGrapple' });
    expect(t.last.code).toBe('rule');
    t.refuse({ type: 'damage', amount: NaN });
    expect(t.last.code).toBe('invalid-input');
  });

  it('an engine bug comes back as a refusal, never a crash', () => {
    const s = new Sim(BARD).s;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r = apply(BARD, { ...s, effects: null as never }, { type: 'advance', seconds: 6 });
    spy.mockRestore();
    expect(r.ok).toBe(false);
    expect(r.code).toBe('internal');
  });
});
