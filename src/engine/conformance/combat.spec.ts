/**
 * Rules conformance: action economy, movement, combat actions, surprise,
 * conditions that affect acting and moving, ammunition (PHB ch. 9, appendix A).
 */
import { ARTIFICER, BARD } from '../characters';
import { hasCondition, moveRemaining, speed, turnLeft } from '../derive';
import { apply } from '../engine';
import { Sim } from '../testing/helpers';

const punch = { type: 'attack', attack: 'unarmed' } as const;
const oa = { type: 'attack', attack: 'unarmed', opportunity: true } as const;

describe('action economy (PHB p.189–190)', () => {
  it('one action per turn: a second attack action is refused (no Extra Attack)', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do(punch);
    t.refuse(punch);
  });

  it('one bonus action per turn', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Artificer' });
    t.refuse({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Rogue' });
  });

  it('a new turn refreshes the action and bonus action', () => {
    const t = new Sim(BARD).fight();
    t.do(punch);
    t.do({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Artificer' });
    t.nextTurn();
    t.do(punch);
    t.do({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Rogue' });
  });

  it('one reaction per round: after an opportunity attack, Shield is refused', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'endTurn' });
    t.do(oa);
    t.refuse({ type: 'cast', spell: 'Shield' });
  });

  it('PHB p.190: the reaction comes back at the start of your turn', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'endTurn' });
    t.do(oa);
    t.do({ type: 'startTurn' });
    expect(t.s.combat!.reaction).toBe(false);
    t.do({ type: 'endTurn' });
    t.do(oa);
  });

  it('PHB p.190: a creature that isn’t surprised can react before its first turn', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'startCombat' });
    t.do(oa);
  });

  it('PHB p.189: actions are taken on your own turn', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'endTurn' });
    t.refuse(punch);
  });

  it('PHB p.189: bonus actions are taken on your own turn', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'endTurn' });
    t.refuse({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Artificer' });
  });

  it('PHB p.195: an opportunity attack uses the reaction, not the action', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'endTurn' });
    t.do({ type: 'attack', attack: 'rapier', opportunity: true });
    expect(t.s.combat!.reaction).toBe(true);
    expect(t.s.combat!.action).toBe(false);
  });

  it('PHB p.195: an opportunity attack is a melee attack — not a hand crossbow shot', () => {
    const t = new Sim(BARD);
    t.do({ type: 'equip', hand: 'left', item: 'hand-crossbow' });
    t.fight();
    t.do({ type: 'endTurn' });
    t.refuse({ type: 'attack', attack: 'hand-crossbow', opportunity: true });
  });

  it('PHB p.195: an opportunity attack needs an unused reaction', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'endTurn' });
    t.do({ type: 'attack', attack: 'rapier', opportunity: true });
    t.refuse({ type: 'attack', attack: 'rapier', opportunity: true });
  });

  it('PHB p.195: attacking reveals a hidden attacker', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'setHidden', hidden: true });
    t.do({ type: 'attack', attack: 'rapier' });
    expect(t.s.hidden).toBe(false);
  });

  it('PHB p.195: a weapon must be in hand to attack with it', () => {
    const t = new Sim(BARD).fight();
    t.refuse({ type: 'attack', attack: 'dagger' });
  });
});

describe('incapacitated (PHB p.290)', () => {
  it('an incapacitated creature can’t take actions', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'toggleCondition', condition: 'incapacitated' });
    t.refuse(punch);
    t.refuse({ type: 'combatAction', kind: 'dodge' });
  });

  it('an incapacitated creature can’t take bonus actions', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'toggleCondition', condition: 'incapacitated' });
    t.refuse({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Artificer' });
  });

  it('an incapacitated creature can’t take reactions', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'endTurn' });
    t.do({ type: 'toggleCondition', condition: 'stunned' });
    t.refuse(oa);
    t.refuse({ type: 'flashOfGenius', target: 'Bard’s save' });
  });

  it('the turn summary shows nothing available while incapacitated', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'toggleCondition', condition: 'paralyzed' });
    expect(turnLeft(BARD, t.s)).toMatchObject({ action: false, bonus: false, reaction: false, move: 0 });
  });

  it('PHB p.290: incapacitated alone doesn’t stop you moving', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'toggleCondition', condition: 'incapacitated' });
    t.do({ type: 'move', feet: 30 });
  });

  it('PHB p.292: falling unconscious (e.g. Sleep) at positive HP — you fall prone and drop what you hold', () => {
    const t = new Sim(BARD);
    t.do({ type: 'toggleCondition', condition: 'unconscious' });
    expect(hasCondition(t.s, 'prone')).toBe(true);
    expect(t.s.hands.right).toBeNull();
  });

  it('PHB p.197: starting your turn at 0 HP means a death save is due', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'damage', amount: 38 });
    t.nextTurn();
    expect(t.s.combat!.deathSaveDue).toBe(true);
  });

  it('PHB p.197: a stable creature starting its turn at 0 HP makes no death save', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'damage', amount: 38 });
    t.do({ type: 'stabilized' });
    t.nextTurn();
    expect(t.s.combat!.deathSaveDue).toBe(false);
  });

  it('PHB p.292: an unconscious creature can’t move or act', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'damage', amount: 38 });
    expect(speed(BARD, t.s)).toBe(0);
    t.refuse({ type: 'move', feet: 5 });
    t.refuse(punch);
  });
});

describe('movement (PHB p.190–192)', () => {
  it('you can move up to your speed (30 ft), not further', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'move', feet: 30 });
    t.refuse({ type: 'move', feet: 5 });
  });

  it('PHB p.190: movement can be broken up around your action', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'move', feet: 10 });
    t.do(punch);
    t.do({ type: 'move', feet: 20 });
    expect(moveRemaining(BARD, t.s)).toBe(0);
  });

  it('PHB p.192: Dash adds your speed again for the turn, even after moving', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'move', feet: 30 });
    t.do({ type: 'combatAction', kind: 'dash' });
    t.do({ type: 'move', feet: 30 });
    t.refuse({ type: 'move', feet: 5 });
  });

  it('PHB p.192: Dash only lasts for the current turn', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'combatAction', kind: 'dash' });
    t.do({ type: 'endTurn' });
    expect(t.s.combat!.dash).toBe(false);
    t.do({ type: 'startTurn' });
    expect(moveRemaining(BARD, t.s)).toBe(30);
  });

  it('PHB p.192: Disengage only lasts for the current turn', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'combatAction', kind: 'disengage' });
    expect(t.s.combat!.disengage).toBe(true);
    t.do({ type: 'endTurn' });
    expect(t.s.combat!.disengage).toBe(false);
  });

  it('PHB p.190: difficult terrain costs 1 extra foot per foot (15 ft uses all 30)', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'move', feet: 15, terrain: 'difficult' });
    expect(moveRemaining(BARD, t.s)).toBe(0);
  });

  it('PHB p.191: crawling costs 1 extra foot per foot', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'move', feet: 10, terrain: 'crawl' });
    expect(moveRemaining(BARD, t.s)).toBe(10);
  });

  it('PHB p.191: crawling through difficult terrain costs 2 extra feet per foot', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'move', feet: 10, terrain: 'crawl-difficult' });
    expect(moveRemaining(BARD, t.s)).toBe(0);
  });

  it('PHB p.182: climbing without a climbing speed costs 1 extra foot per foot', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'move', feet: 10, terrain: 'climb' });
    expect(moveRemaining(BARD, t.s)).toBe(10);
  });

  it('PHB p.182: swimming without a swimming speed costs 1 extra foot per foot', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'move', feet: 10, terrain: 'swim' });
    expect(moveRemaining(ARTIFICER, t.s)).toBe(5);
  });

  it('PHB p.191: a move that costs more than you have left is refused', () => {
    const t = new Sim(ARTIFICER).fight();
    t.refuse({ type: 'move', feet: 15, terrain: 'difficult' });
  });

  it('PHB p.190–191: standing up from prone costs half your speed (Bard 15 of 30)', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'dropProne' });
    t.do({ type: 'standUp' });
    expect(hasCondition(t.s, 'prone')).toBe(false);
    expect(moveRemaining(BARD, t.s)).toBe(15);
  });

  it('PHB p.190 + p.7: Artificer (25 ft) stands for half his speed rounded down — 12 ft — leaving 13', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'dropProne' });
    t.do({ type: 'standUp' });
    expect(moveRemaining(ARTIFICER, t.s)).toBe(13);
  });

  it('PHB p.191: you can’t stand up without half your speed left', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'move', feet: 20 });
    t.do({ type: 'dropProne' });
    t.refuse({ type: 'standUp' });
  });

  it('PHB p.292: a prone creature’s only movement is crawling (10 ft costs 20 ft) unless it stands', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'dropProne' });
    const r = apply(BARD, t.s, { type: 'move', feet: 10 });
    expect(r.ok ? moveRemaining(BARD, r.state) : 10).toBe(10);
  });

  it('PHB p.191: you can’t stand up while your speed is 0 (prone and grappled)', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'dropProne' });
    t.do({ type: 'toggleCondition', condition: 'grappled' });
    t.refuse({ type: 'standUp' });
  });

  it('PHB p.191 + p.291: at exhaustion 2 Artificer’s speed is 12, so standing costs 6', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'setExhaustion', level: 2 });
    t.fight();
    t.do({ type: 'dropProne' });
    t.do({ type: 'standUp' });
    expect(moveRemaining(ARTIFICER, t.s)).toBe(6);
  });

  it('PHB p.190: dropping prone costs no movement', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'dropProne' });
    expect(moveRemaining(BARD, t.s)).toBe(30);
  });

  it('PHB p.189: you move on your own turn', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'endTurn' });
    t.refuse({ type: 'move', feet: 5 });
  });

  it('PHB p.290: grappled — speed 0', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'toggleCondition', condition: 'grappled' });
    expect(speed(BARD, t.s)).toBe(0);
    t.refuse({ type: 'move', feet: 5 });
  });

  it.each(['paralyzed', 'stunned', 'petrified', 'unconscious'] as const)('PHB p.291–292: %s — can’t move (speed 0)', cond => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'toggleCondition', condition: cond });
    expect(speed(BARD, t.s)).toBe(0);
  });

  it.each(['charmed', 'frightened', 'poisoned', 'blinded', 'deafened'] as const)('PHB p.290–292: %s doesn’t change speed', cond => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'toggleCondition', condition: cond });
    expect(speed(BARD, t.s)).toBe(30);
  });

  it('PHB p.292: restrained — speed 0', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'toggleCondition', condition: 'restrained' });
    expect(speed(BARD, t.s)).toBe(0);
  });

  it('PHB p.292: prone alone doesn’t reduce speed', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'dropProne' });
    expect(speed(BARD, t.s)).toBe(30);
  });

  it('PHB p.195: dragging a grappled creature halves your speed', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'combatAction', kind: 'grapple', text: 'kobold', success: true });
    t.do({ type: 'setDragging', dragging: true });
    expect(speed(BARD, t.s)).toBe(15);
  });
});

describe('exhaustion (PHB p.291)', () => {
  it('level 2: speed halved (Bard 30 → 15)', () => {
    const t = new Sim(BARD);
    t.do({ type: 'setExhaustion', level: 2 });
    expect(speed(BARD, t.s)).toBe(15);
  });

  it('level 2: speed halved, rounded down (Artificer 25 → 12)', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'setExhaustion', level: 2 });
    expect(speed(ARTIFICER, t.s)).toBe(12);
  });

  it('level 1 has no speed effect', () => {
    const t = new Sim(BARD);
    t.do({ type: 'setExhaustion', level: 1 });
    expect(speed(BARD, t.s)).toBe(30);
  });

  it('level 2: Dash doubles the halved speed (15 → 30)', () => {
    const t = new Sim(BARD);
    t.do({ type: 'setExhaustion', level: 2 });
    t.fight();
    t.do({ type: 'combatAction', kind: 'dash' });
    expect(moveRemaining(BARD, t.s)).toBe(30);
  });

  it('level 4: HP maximum halved (Artificer 59 → 29)', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'setExhaustion', level: 4 });
    expect(t.s.hp).toBe(29);
  });

  it('level 5: speed reduced to 0', () => {
    const t = new Sim(BARD).do({ type: 'setExhaustion', level: 5 });
    expect(speed(BARD, t.state)).toBe(0);
  });
});

describe('Dodge and Help (PHB p.192)', () => {
  it('Dodge lasts until the start of your next turn', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'combatAction', kind: 'dodge' });
    t.do({ type: 'endTurn' });
    expect(t.s.effects.some(e => e.tag === 'dodge')).toBe(true);
    t.do({ type: 'startTurn' });
    expect(t.s.effects.some(e => e.tag === 'dodge')).toBe(false);
  });

  it('Dodge is lost if you become incapacitated', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'combatAction', kind: 'dodge' });
    t.do({ type: 'endTurn' });
    t.do({ type: 'toggleCondition', condition: 'stunned' });
    expect(t.s.effects.some(e => e.tag === 'dodge')).toBe(false);
  });

  it('Dodge is lost if your speed drops to 0', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'combatAction', kind: 'dodge' });
    t.do({ type: 'endTurn' });
    t.do({ type: 'toggleCondition', condition: 'grappled' });
    expect(t.s.effects.some(e => e.tag === 'dodge')).toBe(false);
  });

  it('Help lasts until the start of your next turn', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'combatAction', kind: 'help', text: 'Artificer' });
    t.do({ type: 'endTurn' });
    expect(t.s.effects.some(e => e.tag === 'help')).toBe(true);
    t.do({ type: 'startTurn' });
    expect(t.s.effects.some(e => e.tag === 'help')).toBe(false);
  });

  it('Dodge and Help each take the action', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'combatAction', kind: 'dodge' });
    t.refuse({ type: 'combatAction', kind: 'help', text: 'Artificer' });
  });
});

describe('surprise (PHB p.189)', () => {
  const surprised = () => { const t = new Sim(BARD); t.do({ type: 'startCombat', surprised: true }); return t; };

  it('no reaction before your first turn', () => {
    surprised().refuse({ type: 'attack', attack: 'rapier', opportunity: true });
  });

  it('no action on your first turn', () => {
    const t = surprised();
    t.do({ type: 'startTurn' });
    t.refuse({ type: 'attack', attack: 'rapier' });
  });

  it('no movement on your first turn', () => {
    const t = surprised();
    t.do({ type: 'startTurn' });
    t.refuse({ type: 'move', feet: 5 });
  });

  it('Sage Advice: no bonus action on your first turn either', () => {
    const t = surprised();
    t.do({ type: 'startTurn' });
    t.refuse({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Artificer' });
  });

  it('no reaction until that first turn ends', () => {
    const t = surprised();
    t.do({ type: 'startTurn' });
    t.refuse({ type: 'attack', attack: 'rapier', opportunity: true });
  });

  it('after your first turn ends, you can react', () => {
    const t = surprised();
    t.do({ type: 'startTurn' });
    t.do({ type: 'endTurn' });
    t.do({ type: 'attack', attack: 'rapier', opportunity: true });
  });

  // PHB p.190 says the free interaction happens "during either your move or your action";
  // a surprised creature has neither on its first turn. Not stated outright — DM call.
  it.skip('PHB p.189–190 (ambiguous): no free object interaction on a surprised first turn', () => {
    const t = surprised();
    t.do({ type: 'startTurn' });
    t.refuse({ type: 'equip', hand: 'left', item: 'dagger' });
  });

  it('your second turn is normal', () => {
    const t = surprised();
    t.do({ type: 'startTurn' });
    t.nextTurn();
    t.do({ type: 'move', feet: 30 });
    t.do({ type: 'attack', attack: 'rapier' });
  });
});

describe('grappling (PHB p.195)', () => {
  it('grappling needs at least one free hand (Artificer holds a shield and a wand)', () => {
    const t = new Sim(ARTIFICER).fight();
    t.refuse({ type: 'combatAction', kind: 'grapple', text: 'kobold', success: true });
  });

  it('with a free hand, a grapple replaces an attack (uses the action)', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'combatAction', kind: 'grapple', text: 'kobold', success: true });
    expect(t.s.grappling?.target).toBe('kobold');
    expect(t.s.combat!.action).toBe(true);
  });

  it('PHB p.195 + p.254: a grapple is a special melee attack, so it ends your own Invisibility', () => {
    const t = new Sim(BARD);
    t.do({ type: 'cast', spell: 'Invisibility', target: 'self' });
    t.fight();
    t.do({ type: 'combatAction', kind: 'grapple', text: 'kobold', success: true });
    expect(hasCondition(t.s, 'invisible')).toBe(false);
  });

  it('PHB p.290: a grapple ends if the grappler is incapacitated', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'combatAction', kind: 'grapple', text: 'kobold', success: true });
    t.do({ type: 'toggleCondition', condition: 'stunned' });
    expect(t.s.grappling).toBeNull();
  });
});

describe('ammunition (PHB p.146)', () => {
  // Loading a one-handed weapon needs the other hand free (PHB p.146): rapier stowed.
  const armed = () => { const t = new Sim(BARD); t.do({ type: 'stow', hand: 'right' }); t.do({ type: 'equip', hand: 'left', item: 'hand-crossbow' }); return t; };

  it('each attack expends one piece of ammunition', () => {
    const t = armed().fight();
    t.do({ type: 'attack', attack: 'hand-crossbow' });
    expect(t.s.resources['bolts']).toBe(19);
  });

  it('with no ammunition left, the weapon can’t be fired', () => {
    const t = armed();
    t.do({ type: 'editResource', resource: 'bolts', value: 0 });
    t.fight();
    t.refuse({ type: 'attack', attack: 'hand-crossbow' });
  });

  it('after the battle, a minute of searching recovers half the expended ammunition (3 fired → 1 back)', () => {
    const t = armed().fight();
    t.do({ type: 'attack', attack: 'hand-crossbow' });
    t.nextTurn().do({ type: 'attack', attack: 'hand-crossbow' });
    t.nextTurn().do({ type: 'attack', attack: 'hand-crossbow' });
    t.do({ type: 'endCombat' });
    const before = t.s.clock.now;
    t.do({ type: 'recoverAmmo', resource: 'bolts' });
    expect(t.s.resources['bolts']).toBe(18);
    expect(t.s.clock.now).toBe(before + 60);
  });

  it('half of 4 fired is 2', () => {
    const t = armed().fight();
    for (let i = 0; i < 4; i++) { t.do({ type: 'attack', attack: 'hand-crossbow' }); t.nextTurn(); }
    t.do({ type: 'endCombat' });
    t.do({ type: 'recoverAmmo', resource: 'bolts' });
    expect(t.s.resources['bolts']).toBe(18);
  });

  it('ammunition is recovered at the end of the battle, not during it', () => {
    const t = armed().fight();
    t.do({ type: 'attack', attack: 'hand-crossbow' });
    t.refuse({ type: 'recoverAmmo', resource: 'bolts' });
  });

  it('PHB p.147: a two-handed weapon (light crossbow) needs both hands free to wield', () => {
    const t = new Sim(ARTIFICER);
    t.refuse({ type: 'equip', hand: 'right', item: 'crossbow' });
    t.do({ type: 'stow', hand: 'left' });
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'crossbow' });
    expect(t.s.hands).toEqual({ left: 'crossbow', right: 'crossbow' });
    t.fight().do({ type: 'attack', attack: 'crossbow' });
    expect(t.s.resources['bolts']).toBe(19);
  });
});

describe('object interactions (PHB p.190)', () => {
  it('one free object interaction per turn; a second needs the Use an Object action', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'equip', hand: 'left', item: 'dagger' });
    t.refuse({ type: 'stow', hand: 'right' });
    t.do({ type: 'stow', hand: 'right', via: 'action' });
    expect(t.s.combat!.action).toBe(true);
  });

  it('the free interaction comes back next turn', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'equip', hand: 'left', item: 'dagger' });
    t.nextTurn();
    t.do({ type: 'stow', hand: 'left' });
  });

  it('house rule (Artificer): a free draw and a free stow besides the object interaction', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'thieves' });
    t.do({ type: 'objectInteraction', text: 'open the door' });
    t.refuse({ type: 'stow', hand: 'right' });
  });

  it('PHB p.190: dropping an item takes no action or interaction', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'equip', hand: 'left', item: 'dagger' });
    t.do({ type: 'drop', hand: 'right' });
    expect(t.s.hands.right).toBeNull();
  });

  it('table rule: switching weapons (stow one, draw another) is one free interaction, once per turn', () => {
    const t = new Sim(BARD).fight();
    expect(t.s.hands.right).toBe('rapier');
    t.do({ type: 'equip', hand: 'right', item: 'dagger', swap: true });
    expect(t.s.hands.right).toBe('dagger');
    expect(t.s.combat!.object).toBe(true);
    expect(t.s.combat!.action).toBe(false);
    expect(t.texts()).toEqual(['Swapped Rapier for Dagger in your right hand.']);
    // A second switch the same turn costs the action.
    expect(t.refuse({ type: 'equip', hand: 'right', item: 'rapier', swap: true })).toMatch(/switching weapons again costs your action/);
    t.do({ type: 'equip', hand: 'right', item: 'rapier', swap: true, via: 'action' });
    expect(t.s.combat!.action).toBe(true);
    // Next turn it's free again.
    t.nextTurn().do({ type: 'equip', hand: 'right', item: 'dagger', swap: true });
  });

  it('without swap, drawing into a full hand still asks you to stow first', () => {
    const t = new Sim(BARD).fight();
    expect(t.refuse({ type: 'equip', hand: 'right', item: 'dagger' })).toMatch(/Stow it first, or swap it/);
  });

  it('a swap can trade a one-handed weapon for a two-handed one, and back', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'stow', hand: 'left', via: 'action' }); // the shield comes off with the action
    t.nextTurn();
    t.do({ type: 'equip', hand: 'right', item: 'crossbow', swap: true });
    expect(t.s.hands).toEqual({ left: 'crossbow', right: 'crossbow' });
    t.nextTurn();
    t.do({ type: 'equip', hand: 'right', item: 'wand', swap: true });
    expect(t.s.hands).toEqual({ left: null, right: 'wand' });
  });

  it('house rule (Artificer): a swap uses the free stow and the free draw together', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'equip', hand: 'right', item: 'hammer', swap: true });
    expect(t.s.combat!.draw && t.s.combat!.stow).toBe(true);
    expect(t.s.combat!.object).toBe(false);
    t.refuse({ type: 'equip', hand: 'right', item: 'wand', swap: true });
  });

  it('a swap never takes both hands’ items, and never a strapped-on shield', () => {
    const t = new Sim(BARD);
    t.do({ type: 'equip', hand: 'left', item: 'dagger' });
    t.fight();
    expect(t.refuse({ type: 'equip', hand: 'right', item: 'concertina', swap: true })).toMatch(/Both hands hold something/);
    const f = new Sim(ARTIFICER).fight();
    expect(f.refuse({ type: 'equip', hand: 'left', item: 'hammer', swap: true })).toMatch(/PHB p. 146/);
  });

  it('PHB p.146: a strapped-on shield can’t just be dropped to skip the doff action', () => {
    const t = new Sim(ARTIFICER).fight();
    expect(t.refuse({ type: 'drop', hand: 'left' })).toMatch(/doffing it takes an action/);
  });

  it('an unconscious character can’t draw or stow, even out of combat', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'damage', amount: t.s.hp });
    expect(t.refuse({ type: 'equip', hand: 'right', item: 'wand' })).toMatch(/unconscious/);
  });

  it('PHB p.146: doffing a shield takes an action — it isn’t a free stow', () => {
    const t = new Sim(ARTIFICER).fight();
    t.refuse({ type: 'stow', hand: 'left' });
    t.do({ type: 'stow', hand: 'left', via: 'action' });
    expect(t.s.combat!.action).toBe(true);
  });

  it('PHB p.146: donning a shield takes an action — it isn’t a free draw', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'stow', hand: 'left' });
    t.fight();
    t.refuse({ type: 'equip', hand: 'left', item: 'shield' });
    t.do({ type: 'equip', hand: 'left', item: 'shield', via: 'action' });
  });
});
