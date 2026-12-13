/**
 * Rules conformance: spellcasting (PHB ch. 10, TCoE Artificer, PHB Bard).
 */
import { MINUTE } from '../core';
import { ARTIFICER, BARD } from '../characters';
import { CharacterDef, SpellDef } from '../defs';
import { ac, castable, hasCondition, lowestSlot, spell } from '../derive';
import { Sim } from '../testing/helpers';

const names = (def: CharacterDef, t: Sim) => castable(def, t.s).map(s => s.name);

/** Artificer with a bonus-action spell, to exercise the bonus-action spell rule with a reaction spell. */
const ARTIFICER_HW: CharacterDef = {
  ...ARTIFICER,
  spells: [...ARTIFICER.spells, { ...BARD.spells.find(s => s.name === 'Healing Word')!, always: true }],
};

/** Artificer with one more artificer spell than his prepared limit allows. */
const featherFall: SpellDef = {
  id: 'feather-fall', use: 'defense', name: 'Feather Fall', level: 1, school: 'Transmutation', time: 'reaction', range: '60 ft',
  components: 'V, M', duration: '1 minute', summary: 'Slow falls', desc: 'Up to five falling creatures descend slowly.',
};
const ARTIFICER_PLUS: CharacterDef = { ...ARTIFICER, spells: [...ARTIFICER.spells, featherFall] };

describe('spell slots', () => {
  it('PHB p.201: casting a leveled spell expends a slot of that level', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'cast', spell: 'Cure Wounds' });
    expect(t.s.slots).toEqual([3, 3]);
  });

  it('PHB p.201: cantrips are cast at will, without slots', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'cast', spell: 'Fire Bolt' });
    expect(t.s.slots).toEqual([4, 3]);
  });

  it('PHB p.201: casting with a higher-level slot expends that slot', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'cast', spell: 'Cure Wounds', slot: 2 });
    expect(t.s.slots).toEqual([4, 2]);
  });

  it('PHB p.230: Cure Wounds upcast heals +1d8 per slot level above 1st (2nd → 2d8+4)', () => {
    expect(spell(ARTIFICER, 'Cure Wounds')!.rolls!(2)[0].spec).toBe('2d8+4');
  });

  it('PHB p.250: Healing Word upcast heals +1d4 per slot level above 1st (2nd → 2d4+4)', () => {
    expect(spell(BARD, 'Healing Word')!.rolls!(2)[0].spec).toBe('2d4+4');
  });

  it('PHB p.282: Thunderwave upcast adds 1d8 per level above 1st (2nd → 3d8)', () => {
    expect(spell(ARTIFICER, 'Thunderwave')!.rolls!(2)[0].spec).toBe('3d8');
    expect(spell(ARTIFICER, 'Thunderwave')!.rolls!(1)[0].spec).toBe('2d8');
  });

  it('PHB p.275: Shatter is 3d8, +1d8 per level above 2nd (3rd → 4d8)', () => {
    expect(spell(BARD, 'Shatter')!.rolls!(2)[0].spec).toBe('3d8');
    expect(spell(BARD, 'Shatter')!.rolls!(3)[0].spec).toBe('4d8');
  });

  it('PHB p.273: Scorching Ray creates 3 rays, one more per level above 2nd', () => {
    expect(spell(ARTIFICER, 'Scorching Ray')!.rays!(2)).toBe(3);
    expect(spell(ARTIFICER, 'Scorching Ray')!.rays!(3)).toBe(4);
  });

  it('PHB p.201: a spell can’t be cast with a slot lower than its level', () => {
    new Sim(ARTIFICER).refuse({ type: 'cast', spell: 'Web', slot: 1 });
  });

  it('PHB p.201: without the slot level you choose, the spell can’t be cast that way', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'editSlots', level: 2, value: 0 });
    t.refuse({ type: 'cast', spell: 'Cure Wounds', slot: 2 });
  });

  it('default: a spell uses the lowest available slot of its level or higher', () => {
    const t = new Sim(BARD);
    t.do({ type: 'editSlots', level: 1, value: 0 });
    t.do({ type: 'cast', spell: 'Healing Word' });
    expect(t.s.slots).toEqual([0, 2, 2]);
    expect(lowestSlot(t.s, 1)).toBe(2);
  });

  it('PHB p.201: with no slots of the spell’s level or higher left, it can’t be cast', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'editSlots', level: 1, value: 0 });
    t.do({ type: 'editSlots', level: 2, value: 0 });
    t.refuse({ type: 'cast', spell: 'Cure Wounds' });
  });

  it('PHB p.201: 3rd-level Hypnotic Pattern can’t fall back on lower slots once both 3rd-level slots are used', () => {
    const t = new Sim(BARD);
    t.do({ type: 'cast', spell: 'Hypnotic Pattern' });
    t.do({ type: 'cast', spell: 'Hypnotic Pattern' });
    expect(t.s.slots[2]).toBe(0);
    t.refuse({ type: 'cast', spell: 'Hypnotic Pattern' });
  });

  it('a slot level the character doesn’t have (Bard 4th) is refused', () => {
    new Sim(BARD).refuse({ type: 'cast', spell: 'Healing Word', slot: 4 });
  });
});

describe('prepared and known spells', () => {
  it('TCoE p.13: an Artificer can cast cantrips, always-prepared spells and the prepared list', () => {
    const t = new Sim(ARTIFICER);
    expect(names(ARTIFICER, t).sort()).toEqual([...ARTIFICER.spells.map(s => s.name)].sort());
  });

  it('TCoE p.13: an unprepared spell can’t be cast', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'longRest' });
    t.do({ type: 'togglePrepared', spell: 'Grease' });
    expect(names(ARTIFICER, t)).not.toContain('Grease');
    t.refuse({ type: 'cast', spell: 'Grease' });
  });

  it('TCoE p.17: always-prepared Artillerist spells can’t be unprepared and stay castable', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'longRest' });
    t.refuse({ type: 'togglePrepared', spell: 'Thunderwave' });
    expect(t.s.prepared).not.toContain('Thunderwave');
    t.do({ type: 'cast', spell: 'Thunderwave' });
  });

  it('TCoE p.13/p.17: always-prepared spells don’t count against the 7-spell limit, but an 8th choice is refused', () => {
    const t = new Sim(ARTIFICER_PLUS);
    t.do({ type: 'longRest' });
    expect(t.s.prepared).toHaveLength(7);
    t.refuse({ type: 'togglePrepared', spell: 'Feather Fall' });
    t.do({ type: 'togglePrepared', spell: 'Grease' });
    t.do({ type: 'togglePrepared', spell: 'Feather Fall' });
    expect(t.s.prepared).toContain('Feather Fall');
  });

  it('TCoE p.13: the prepared list changes when you finish a long rest, not at other times', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'longRest' });
    t.do({ type: 'advance', seconds: 3 * 3600 });
    t.refuse({ type: 'togglePrepared', spell: 'Grease' });
  });

  it('PHB p.52: a bard knows spells — every known spell is castable and nothing is prepared', () => {
    const t = new Sim(BARD);
    expect(names(BARD, t)).toHaveLength(BARD.spells.length);
    t.refuse({ type: 'togglePrepared', spell: 'Shatter' });
  });
});

describe('ritual casting', () => {
  it('PHB p.201–202: a ritual takes 10 minutes longer and expends no slot', () => {
    const t = new Sim(ARTIFICER);
    const start = t.s.clock.now;
    t.do({ type: 'cast', spell: 'Detect Magic', ritual: true });
    expect(t.s.slots).toEqual([4, 3]);
    expect(t.s.clock.now).toBe(start + 10 * MINUTE);
    expect(t.s.conc?.spell).toBe('Detect Magic');
  });

  it('PHB p.201–202: cast normally, Detect Magic does expend a slot and takes no extra time', () => {
    const t = new Sim(ARTIFICER);
    const start = t.s.clock.now;
    t.do({ type: 'cast', spell: 'Detect Magic' });
    expect(t.s.slots).toEqual([3, 3]);
    expect(t.s.clock.now).toBe(start);
  });

  it('PHB p.201: only spells with the ritual tag can be cast as rituals', () => {
    new Sim(ARTIFICER).refuse({ type: 'cast', spell: 'Grease', ritual: true });
  });

  it('TCoE p.13: an Artificer can cast a ritual only if the spell is prepared', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'longRest' });
    t.do({ type: 'togglePrepared', spell: 'Detect Magic' });
    t.refuse({ type: 'cast', spell: 'Detect Magic', ritual: true });
  });

  it('PHB p.201: a 10-minute ritual can’t be cast within a 6-second combat round', () => {
    new Sim(ARTIFICER).fight().refuse({ type: 'cast', spell: 'Detect Magic', ritual: true });
  });
});

describe('casting times', () => {
  it('PHB p.202: a 1-minute casting time (Mending) takes a minute of game time outside combat', () => {
    const t = new Sim(ARTIFICER);
    const start = t.s.clock.now;
    t.do({ type: 'cast', spell: 'Mending' });
    expect(t.s.clock.now).toBe(start + MINUTE);
  });

  it('PHB p.202: a 1-minute casting time can’t be completed in a single combat turn', () => {
    new Sim(ARTIFICER).fight().refuse({ type: 'cast', spell: 'Mending' });
  });

  it('PHB p.189/p.202: an action spell can only be cast on your own turn', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'endTurn' });
    t.refuse({ type: 'cast', spell: 'Fire Bolt' });
  });

  it('PHB p.190/p.202: a bonus-action spell can only be cast on your own turn', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'endTurn' });
    t.refuse({ type: 'cast', spell: 'Healing Word' });
  });

  it('PHB p.202: an action spell uses your action — a second action spell that turn is refused', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'cast', spell: 'Fire Bolt' });
    expect(t.s.combat!.action).toBe(true);
    t.refuse({ type: 'cast', spell: 'Fire Bolt' });
  });

  it('PHB p.202: a reaction spell can be cast on someone else’s turn', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'endTurn' });
    t.do({ type: 'cast', spell: 'Shield' });
    expect(t.s.combat!.reaction).toBe(true);
  });

  it('PHB p.192–193: you can’t cast spells while incapacitated', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'toggleCondition', condition: 'stunned' });
    t.refuse({ type: 'cast', spell: 'Fire Bolt' });
    t.refuse({ type: 'cast', spell: 'Shield' });
  });
});

describe('the 2014 bonus-action spell rule (PHB p.202)', () => {
  it('bonus-action spell first, then an action cantrip: allowed', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'cast', spell: 'Healing Word' });
    t.do({ type: 'cast', spell: 'Vicious Mockery' });
  });

  it('action cantrip first, then a bonus-action spell: allowed', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'cast', spell: 'Minor Illusion' });
    t.do({ type: 'cast', spell: 'Healing Word' });
  });

  it('bonus-action spell first, then a leveled action spell: refused', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'cast', spell: 'Healing Word' });
    t.refuse({ type: 'cast', spell: 'Shatter' });
    expect(t.s.slots[1]).toBe(3);
  });

  it('leveled action spell first, then a bonus-action spell: refused', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'cast', spell: 'Shatter' });
    t.refuse({ type: 'cast', spell: 'Healing Word' });
  });

  it('the restriction is per turn: Healing Word on one turn, Shatter on the next is fine', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'cast', spell: 'Healing Word' });
    t.nextTurn();
    t.do({ type: 'cast', spell: 'Shatter' });
  });

  it('Sage Advice: after a bonus-action spell, a reaction spell on your own turn is also refused', () => {
    const t = new Sim(ARTIFICER_HW).fight();
    t.do({ type: 'cast', spell: 'Healing Word' });
    t.refuse({ type: 'cast', spell: 'Shield' });
  });

  it('Sage Advice: the rule doesn’t reach other creatures’ turns — Shield after your turn ends is fine', () => {
    const t = new Sim(ARTIFICER_HW).fight();
    t.do({ type: 'cast', spell: 'Healing Word' });
    t.do({ type: 'endTurn' });
    t.do({ type: 'cast', spell: 'Shield' });
    expect(ac(ARTIFICER_HW, t.s)).toBe(24);
  });

  it('a readied leveled spell is cast this turn, so a bonus-action spell after it is refused', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'cast', spell: 'Shatter', readied: { trigger: 'the guards bunch up' } });
    t.refuse({ type: 'cast', spell: 'Healing Word' });
  });

  it('without a bonus-action spell, an action spell and a reaction spell on the same turn are fine', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'cast', spell: 'Thunderwave' });
    t.do({ type: 'cast', spell: 'Shield' });
  });
});

describe('Artificer spellcasting focus (TCoE p.13)', () => {
  it('a focus (the Arcane Firearm wand) in hand allows casting', () => {
    new Sim(ARTIFICER).do({ type: 'cast', spell: 'Fire Bolt' });
  });

  it('without a focus in hand (only the shield), no artificer spell can be cast', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'stow', hand: 'right' });
    t.refuse({ type: 'cast', spell: 'Fire Bolt' });
    t.refuse({ type: 'cast', spell: 'Shield' });
  });

  it('thieves’ tools or artisan’s tools in hand also serve as the focus', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'thieves' });
    t.do({ type: 'cast', spell: 'Fire Bolt' });
  });

  it('PHB p.292: the wand dropped when falling unconscious must be picked up again before casting', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'damage', amount: 59 });
    t.do({ type: 'heal', amount: 5 });
    t.refuse({ type: 'cast', spell: 'Fire Bolt' });
  });

  it('PHB p.203: a bard casting a verbal-only spell needs no hands or focus', () => {
    const t = new Sim(BARD);
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'cast', spell: 'Vicious Mockery' });
  });
});

describe('components (PHB p.203)', () => {
  const fullHands = () => { const t = new Sim(BARD); t.do({ type: 'equip', hand: 'left', item: 'dagger' }); return t; };

  it('a somatic component needs a free hand: rapier and dagger in hand, no Shatter (V, S, M)', () => {
    fullHands().refuse({ type: 'cast', spell: 'Shatter' });
  });

  it('a somatic component needs a free hand: no Hypnotic Pattern (S, M) with both hands full', () => {
    fullHands().refuse({ type: 'cast', spell: 'Hypnotic Pattern' });
  });

  it('a verbal-only spell needs no hands: Vicious Mockery with both hands full is fine', () => {
    fullHands().do({ type: 'cast', spell: 'Vicious Mockery' });
  });

  it('with one hand free, Shatter is fine', () => {
    new Sim(BARD).do({ type: 'cast', spell: 'Shatter' });
  });

  it('TCoE p.13: artificer spells use the focus as a material component, so the focus hand covers S (shield + wand)', () => {
    new Sim(ARTIFICER).do({ type: 'cast', spell: 'Fire Bolt' });
  });
});

describe('Shield (PHB p.275)', () => {
  it('+5 AC until the start of your next turn', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'endTurn' });
    t.do({ type: 'cast', spell: 'Shield' });
    expect(ac(ARTIFICER, t.s)).toBe(24);
    t.do({ type: 'startTurn' });
    expect(ac(ARTIFICER, t.s)).toBe(19);
  });

  it('cast on your own turn, it keeps protecting through other creatures’ turns', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'cast', spell: 'Shield' });
    t.do({ type: 'endTurn' });
    expect(ac(ARTIFICER, t.s)).toBe(24);
  });

  it('uses your reaction, so a second Shield in the same round is refused', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'endTurn' });
    t.do({ type: 'cast', spell: 'Shield' });
    t.refuse({ type: 'cast', spell: 'Shield' });
  });

  it('expends a 1st-level slot', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'cast', spell: 'Shield' });
    expect(t.s.slots).toEqual([3, 3]);
  });

  it('outside combat it lasts one round (6 seconds)', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'cast', spell: 'Shield' });
    t.do({ type: 'advance', seconds: 6 });
    expect(ac(ARTIFICER, t.s)).toBe(19);
  });

  it('PHB p.190: your reaction comes back at the start of your turn, so Shield is available again next round', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'endTurn' });
    t.do({ type: 'cast', spell: 'Shield' });
    t.do({ type: 'startTurn' });
    t.do({ type: 'endTurn' });
    t.do({ type: 'cast', spell: 'Shield' });
    expect(t.s.slots[0]).toBe(2);
  });
});

describe('Invisibility on yourself (PHB p.254)', () => {
  it('casting it on yourself makes you invisible', () => {
    const t = new Sim(BARD);
    t.do({ type: 'cast', spell: 'Invisibility', target: 'self' });
    expect(hasCondition(t.s, 'invisible')).toBe(true);
    expect(t.s.slots[1]).toBe(2);
  });

  it('the spell ends if you attack', () => {
    const t = new Sim(BARD);
    t.do({ type: 'cast', spell: 'Invisibility', target: 'self' });
    t.do({ type: 'attack', attack: 'rapier' });
    expect(hasCondition(t.s, 'invisible')).toBe(false);
    expect(t.s.conc).toBeNull();
  });

  it('the spell ends if you cast a spell (even a cantrip)', () => {
    const t = new Sim(BARD);
    t.do({ type: 'cast', spell: 'Invisibility', target: 'self' });
    t.do({ type: 'cast', spell: 'Prestidigitation' });
    expect(hasCondition(t.s, 'invisible')).toBe(false);
    expect(t.s.conc).toBeNull();
  });

  it('a class feature that isn’t a spell or attack (Bardic Inspiration) doesn’t end it', () => {
    const t = new Sim(BARD);
    t.do({ type: 'cast', spell: 'Invisibility', target: 'self' });
    t.do({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Artificer' });
    expect(hasCondition(t.s, 'invisible')).toBe(true);
  });

  it('cast on someone else, you aren’t invisible and your own attacks don’t end it', () => {
    const t = new Sim(BARD);
    t.do({ type: 'cast', spell: 'Invisibility', target: 'other' });
    expect(hasCondition(t.s, 'invisible')).toBe(false);
    t.do({ type: 'attack', attack: 'rapier' });
    expect(t.s.conc?.spell).toBe('Invisibility');
  });
});

describe('readied spells (PHB p.193)', () => {
  it('readying a spell uses your action and expends the slot at once', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'cast', spell: 'Web', readied: { trigger: 'the ogre comes through the door' } });
    expect(t.s.combat!.action).toBe(true);
    expect(t.s.slots).toEqual([4, 2]);
    expect(t.s.readied?.spell).toBe('Web');
  });

  it('holding the readied spell requires concentration, ending a spell you were concentrating on', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'cast', spell: 'Faerie Fire' });
    t.nextTurn();
    t.do({ type: 'cast', spell: 'Fire Bolt', readied: { trigger: 'a goblin appears' } });
    expect(t.s.conc?.spell).toBe('Fire Bolt');
    expect(t.s.conc?.readied).toBe(true);
  });

  it('releasing it on the trigger uses your reaction; a concentration spell then needs concentration for its duration', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'cast', spell: 'Web', readied: { trigger: 'the ogre comes through the door' } });
    t.do({ type: 'endTurn' });
    t.do({ type: 'releaseReadied' });
    expect(t.s.combat!.reaction).toBe(true);
    expect(t.s.conc?.spell).toBe('Web');
    expect(t.s.conc?.readied).toBeFalsy();
    expect(t.s.conc!.endsAt! - t.s.clock.now).toBe(3600);
  });

  it('a readied non-concentration spell leaves no concentration once released', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'cast', spell: 'Fire Bolt', readied: { trigger: 'a goblin appears' } });
    t.do({ type: 'endTurn' });
    t.do({ type: 'releaseReadied' });
    expect(t.s.conc).toBeNull();
  });

  it('it can’t be released without a reaction', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'cast', spell: 'Fire Bolt', readied: { trigger: 'a goblin appears' } });
    t.do({ type: 'endTurn' });
    t.do({ type: 'cast', spell: 'Shield' });
    t.refuse({ type: 'releaseReadied' });
  });

  it('unreleased by the start of your next turn, it’s lost and the slot stays spent', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'cast', spell: 'Web', readied: { trigger: 'the ogre comes through the door' } });
    t.nextTurn();
    expect(t.s.readied).toBeNull();
    expect(t.s.conc).toBeNull();
    expect(t.s.slots).toEqual([4, 2]);
  });

  it('if concentration breaks while holding it, the spell dissipates', () => {
    const t = new Sim(ARTIFICER).fight();
    t.do({ type: 'cast', spell: 'Web', readied: { trigger: 'the ogre comes through the door' } });
    t.do({ type: 'endTurn' });
    t.do({ type: 'damage', amount: 12 });
    t.do({ type: 'concSave', success: false });
    expect(t.s.readied).toBeNull();
    t.refuse({ type: 'releaseReadied' });
  });

  it('only a spell with a casting time of 1 action can be readied (not Healing Word)', () => {
    new Sim(BARD).fight().refuse({ type: 'cast', spell: 'Healing Word', readied: { trigger: 'Artificer falls' } });
  });

  it('PHB p.193: a readied (non-spell) action is released with your reaction', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'ready', trigger: 'the door opens', response: 'stab', attack: true });
    t.do({ type: 'endTurn' });
    t.do({ type: 'releaseReadied' });
    expect(t.s.combat!.reaction).toBe(true);
  });

  it('PHB p.193: a readied action lapses at the start of your next turn', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'ready', trigger: 'the door opens', response: 'stab' });
    t.nextTurn();
    expect(t.s.readied).toBeNull();
  });
});
