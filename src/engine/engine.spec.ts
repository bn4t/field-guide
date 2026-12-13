import { CLOCK_START, DAY, HOUR, MINUTE, ROUND } from './core';
import { ARTIFICER, BARD } from './characters';
import { ac, castable, moveRemaining, nums, speed } from './derive';
import { apply, applyAll } from './engine';
import { fresh } from './state';
import { Sim, faces, seeded } from './testing/helpers';

const artificer = () => new Sim(ARTIFICER);
const bard = () => new Sim(BARD);

describe('engine: transactions', () => {
  it('never mutates the input state', () => {
    const s = fresh(ARTIFICER);
    const copy = structuredClone(s);
    apply(ARTIFICER, s, { type: 'damage', amount: 12 }, seeded(1));
    expect(s).toEqual(copy);
  });
  it('returns the same state object on refusal', () => {
    const s = fresh(ARTIFICER);
    const r = apply(ARTIFICER, s, { type: 'heal', amount: 0 });
    expect(r.ok).toBe(false);
    expect(r.state).toBe(s);
    expect(r.events).toEqual([]);
  });
  it('stamps events with game time', () => {
    const t = artificer();
    t.do({ type: 'advance', seconds: 10 * MINUTE });
    const r = t.do({ type: 'damage', amount: 3 });
    expect(r.events[0].at).toBe(CLOCK_START + 10 * MINUTE);
  });
  it('applies a batch atomically', () => {
    const s = fresh(ARTIFICER);
    const ok = applyAll(ARTIFICER, s, [{ type: 'damage', amount: 5 }, { type: 'heal', amount: 2 }]);
    expect(ok.ok).toBe(true);
    expect(ok.state.hp).toBe(56);
    const bad = applyAll(ARTIFICER, s, [{ type: 'damage', amount: 5 }, { type: 'heal', amount: -1 }]);
    expect(bad.ok).toBe(false);
    expect(bad.state).toBe(s);
  });
  it('validates amounts', () => {
    const t = artificer();
    for (const amount of [0, -3, Number.NaN, 10000]) expect(t.refuse({ type: 'damage', amount })).toMatch(/whole number/);
  });
});

describe('engine: hit points', () => {
  it('takes temp HP first and logs the split', () => {
    const t = artificer();
    t.do({ type: 'gainTemp', amount: 5 });
    t.do({ type: 'damage', amount: 8 });
    expect(t.s.temp).toBe(0);
    expect(t.s.hp).toBe(56);
    expect(t.texts()[0]).toBe('Took 8 damage (5 to temporary HP): 59 → 56 HP.');
  });
  it('keeps the higher temporary HP', () => {
    const t = artificer();
    t.do({ type: 'gainTemp', amount: 8 });
    t.do({ type: 'gainTemp', amount: 5 });
    expect(t.s.temp).toBe(8);
    expect(t.texts()[0]).toMatch(/doesn’t stack/);
  });
  it('drops to 0, falls unconscious and prone, drops held items but keeps the strapped shield', () => {
    const t = artificer();
    t.do({ type: 'damage', amount: 59 });
    expect(t.s.hp).toBe(0);
    expect(t.s.conditions.map(c => c.id).sort()).toEqual(['prone', 'unconscious']);
    expect(t.s.hands).toEqual({ left: 'shield', right: null });
    expect(t.last.notice).toMatch(/death save/);
  });
  it('wakes up on healing but stays prone', () => {
    const t = artificer();
    t.do({ type: 'damage', amount: 60 });
    t.do({ type: 'heal', amount: 4 });
    expect(t.s.hp).toBe(4);
    expect(t.s.conditions.map(c => c.id)).toEqual(['prone']);
  });
  it('refuses to clear unconscious while at 0 HP', () => {
    const t = artificer();
    t.do({ type: 'damage', amount: 60 });
    expect(t.refuse({ type: 'toggleCondition', condition: 'unconscious' })).toMatch(/Heal first/);
  });
  it('lets edit mode set HP directly with the same consequences', () => {
    const t = artificer();
    t.do({ type: 'cast', spell: 'Web' });
    t.do({ type: 'edit', field: 'hp', value: 0 });
    expect(t.s.conc).toBeNull();
    expect(t.s.conditions.some(c => c.id === 'unconscious')).toBe(true);
    t.do({ type: 'edit', field: 'hp', value: 30 });
    expect(t.s.conditions.some(c => c.id === 'unconscious')).toBe(false);
  });
});

describe('engine: concentration', () => {
  it('queues one save per damage instance', () => {
    const t = artificer();
    t.do({ type: 'cast', spell: 'Web' });
    t.do({ type: 'damage', amount: 30 });
    t.do({ type: 'damage', amount: 4 });
    expect(t.s.concSaves).toEqual([15, 10]);
    t.do({ type: 'concSave', success: true });
    expect(t.s.concSaves).toEqual([10]);
    t.do({ type: 'concSave', success: false });
    expect(t.s.conc).toBeNull();
    expect(t.s.concSaves).toEqual([]);
  });
  it('expires on the clock', () => {
    const t = artificer();
    t.do({ type: 'cast', spell: 'Faerie Fire' });
    expect(t.s.conc!.endsAt).toBe(CLOCK_START + MINUTE);
    t.do({ type: 'advance', seconds: 59 });
    expect(t.s.conc).not.toBeNull();
    t.do({ type: 'advance', seconds: 1 });
    expect(t.s.conc).toBeNull();
    expect(t.texts().join(' ')).toMatch(/duration ran out/);
  });
  it('lasts exactly ten rounds in combat', () => {
    const t = artificer().fight();
    t.do({ type: 'cast', spell: 'Faerie Fire' });
    for (let i = 0; i < 9; i++) t.nextTurn();
    expect(t.s.conc?.spell).toBe('Faerie Fire');
    t.nextTurn();
    expect(t.s.conc).toBeNull();
    expect(t.s.combat!.round).toBe(11);
  });
});

describe('engine: invisibility', () => {
  it('ends on your own spell or attack', () => {
    const t = artificer();
    t.do({ type: 'cast', spell: 'Invisibility', target: 'self' });
    expect(t.s.conditions.find(c => c.id === 'invisible')?.source).toBe('spell:Invisibility');
    t.do({ type: 'cast', spell: 'Fire Bolt' });
    expect(t.s.conc).toBeNull();
    expect(t.s.conditions.some(c => c.id === 'invisible')).toBe(false);
  });
  it('on someone else does not end when you attack', () => {
    const t = artificer();
    t.do({ type: 'cast', spell: 'Invisibility', target: 'other' });
    t.do({ type: 'cast', spell: 'Fire Bolt' });
    expect(t.s.conc?.spell).toBe('Invisibility');
  });
});

describe('engine: spellcasting', () => {
  it('uses the lowest slot unless told otherwise', () => {
    const t = artificer();
    t.do({ type: 'cast', spell: 'Thunderwave' });
    expect(t.s.slots).toEqual([3, 3]);
    t.do({ type: 'cast', spell: 'Thunderwave', slot: 2 });
    expect(t.s.slots).toEqual([3, 2]);
    expect(t.refuse({ type: 'cast', spell: 'Shatter', slot: 1 })).toMatch(/2nd level or higher/);
  });
  it('falls back to higher slots and refuses when empty', () => {
    const t = artificer();
    for (let i = 0; i < 4; i++) t.do({ type: 'cast', spell: 'Grease' });
    t.do({ type: 'cast', spell: 'Grease' });
    expect(t.s.slots).toEqual([0, 2]);
    t.do({ type: 'cast', spell: 'Grease' });
    t.do({ type: 'cast', spell: 'Grease' });
    expect(t.refuse({ type: 'cast', spell: 'Grease' })).toMatch(/No 1st-level or higher/);
  });
  it('tracks Grease as a timed area', () => {
    const t = artificer();
    t.do({ type: 'cast', spell: 'Grease' });
    expect(t.s.effects[0]).toMatchObject({ name: 'Grease (10-ft square)', endsAt: CLOCK_START + MINUTE });
    t.do({ type: 'advance', seconds: MINUTE });
    expect(t.s.effects).toEqual([]);
  });
  it('needs a focus in hand for Artificer', () => {
    const t = artificer();
    t.do({ type: 'stow', hand: 'right' });
    expect(t.refuse({ type: 'cast', spell: 'Fire Bolt' })).toMatch(/focus in hand/);
    t.do({ type: 'equip', hand: 'right', item: 'tinkers' });
    t.do({ type: 'cast', spell: 'Fire Bolt' });
  });
  it('lists castable spells: cantrips, always-prepared and prepared', () => {
    const names = castable(ARTIFICER, fresh(ARTIFICER)).map(s => s.name);
    expect(names).toContain('Shield');
    expect(names).toContain('Web');
    const s = { ...fresh(ARTIFICER), prepared: [] };
    expect(castable(ARTIFICER, s).map(x => x.name)).toEqual(['Fire Bolt', 'Mending', 'Shield', 'Thunderwave', 'Scorching Ray', 'Shatter']);
  });
  it('rituals take ten extra minutes, cost no slot and break concentration', () => {
    const t = artificer();
    t.do({ type: 'cast', spell: 'Web' });
    t.do({ type: 'cast', spell: 'Detect Magic', ritual: true });
    expect(t.s.slots).toEqual([4, 2]);
    expect(t.s.clock.now).toBe(CLOCK_START + 10 * MINUTE);
    expect(t.s.conc!.spell).toBe('Detect Magic');
    expect(t.s.conc!.endsAt).toBe(CLOCK_START + 20 * MINUTE);
    expect(t.refuse({ type: 'cast', spell: 'Grease', ritual: true })).toMatch(/ritual/);
  });
  it('Mending takes a minute outside combat and is refused in combat', () => {
    const t = artificer();
    t.do({ type: 'cast', spell: 'Mending' });
    expect(t.s.clock.now).toBe(CLOCK_START + MINUTE);
    t.fight();
    expect(t.refuse({ type: 'cast', spell: 'Mending' })).toMatch(/doesn’t fit/);
  });
  it('Shield is a reaction until the start of your next turn', () => {
    const t = artificer().fight();
    t.do({ type: 'endTurn' });
    t.do({ type: 'cast', spell: 'Shield' });
    expect(ac(ARTIFICER, t.s)).toBe(24);
    expect(t.s.combat!.reaction).toBe(true);
    expect(t.refuse({ type: 'cast', spell: 'Shield' })).toMatch(/reaction is already used/);
    t.do({ type: 'startTurn' });
    expect(ac(ARTIFICER, t.s)).toBe(19);
    expect(t.s.combat!.reaction).toBe(false);
  });
  it('refuses action spells off-turn in combat', () => {
    const t = artificer().fight();
    t.do({ type: 'endTurn' });
    expect(t.refuse({ type: 'cast', spell: 'Fire Bolt' })).toMatch(/isn’t your turn/);
  });
  it('applies the bonus-action spell rule both ways', () => {
    const a = bard().fight();
    a.do({ type: 'cast', spell: 'Healing Word' });
    expect(a.refuse({ type: 'cast', spell: 'Shatter' })).toMatch(/cantrip/);
    a.do({ type: 'cast', spell: 'Vicious Mockery' });
    const b = bard().fight();
    b.do({ type: 'cast', spell: 'Shatter' });
    expect(b.refuse({ type: 'cast', spell: 'Healing Word' })).toMatch(/bonus-action spell/);
    const c = bard().fight();
    c.do({ type: 'cast', spell: 'Vicious Mockery' });
    c.do({ type: 'cast', spell: 'Healing Word' });
    c.nextTurn();
    c.do({ type: 'cast', spell: 'Shatter' });
  });
  it('readies a spell: slot spent, concentration while held, released by reaction', () => {
    const t = artificer().fight();
    t.do({ type: 'cast', spell: 'Thunderwave', readied: { trigger: 'the ogre steps through the door' } });
    expect(t.s.slots[0]).toBe(3);
    expect(t.s.conc).toMatchObject({ spell: 'Thunderwave', readied: true });
    t.do({ type: 'endTurn' });
    t.do({ type: 'releaseReadied' });
    expect(t.s.conc).toBeNull();
    expect(t.s.combat!.reaction).toBe(true);
  });
  it('a readied spell is lost at the start of your next turn', () => {
    const t = artificer().fight();
    t.do({ type: 'cast', spell: 'Web', readied: { trigger: 'they charge' } });
    t.nextTurn();
    expect(t.s.conc).toBeNull();
    expect(t.s.readied).toBeNull();
    expect(t.s.slots[1]).toBe(2);
  });
  it('a released readied concentration spell keeps concentrating', () => {
    const t = artificer().fight();
    t.do({ type: 'cast', spell: 'Web', readied: { trigger: 'they charge' } });
    t.do({ type: 'endTurn' });
    t.do({ type: 'releaseReadied' });
    expect(t.s.conc).toMatchObject({ spell: 'Web', endsAt: t.s.clock.now + HOUR });
  });
});

describe('engine: turns and the clock', () => {
  it('counts rounds and moves the clock six seconds per round', () => {
    const t = artificer().fight();
    expect(t.s.combat!.round).toBe(1);
    expect(t.s.clock.now).toBe(CLOCK_START);
    t.nextTurn().nextTurn();
    expect(t.s.combat!.round).toBe(3);
    expect(t.s.clock.now).toBe(CLOCK_START + 2 * ROUND);
    t.do({ type: 'endTurn' });
    t.do({ type: 'endCombat' });
    expect(t.s.clock.now).toBe(CLOCK_START + 3 * ROUND);
    expect(t.texts()).toContain('Combat ended after 3 rounds (18 s).');
  });
  it('refuses time skips during combat', () => {
    const t = artificer().fight();
    expect(t.refuse({ type: 'advance', seconds: 60 })).toMatch(/round by round/);
  });
  it('tracks movement with terrain costs and Dash', () => {
    const t = artificer().fight();
    t.do({ type: 'move', feet: 10 });
    t.do({ type: 'move', feet: 5, terrain: 'difficult' });
    expect(moveRemaining(ARTIFICER, t.s)).toBe(5);
    expect(t.refuse({ type: 'move', feet: 10 })).toMatch(/5 ft left/);
    t.do({ type: 'combatAction', kind: 'dash' });
    expect(moveRemaining(ARTIFICER, t.s)).toBe(30);
  });
  it('surprise: no move or action on the first turn, reaction after it ends', () => {
    const t = artificer();
    t.do({ type: 'startCombat', surprised: true });
    expect(t.refuse({ type: 'cast', spell: 'Shield' })).toMatch(/surprised/);
    t.do({ type: 'startTurn' });
    expect(speed(ARTIFICER, t.s)).toBe(0);
    expect(t.refuse({ type: 'cast', spell: 'Fire Bolt' })).toMatch(/already used|surprised/);
    t.do({ type: 'endTurn' });
    t.do({ type: 'cast', spell: 'Shield' });
  });
  it('flags a death save at the start of a dying character’s turn', () => {
    const t = artificer().fight();
    t.do({ type: 'damage', amount: 59 });
    t.nextTurn();
    expect(t.s.combat!.deathSaveDue).toBe(true);
    t.do({ type: 'deathSave', natural: 12 });
    expect(t.s.combat!.deathSaveDue).toBe(false);
    expect(t.s.death.s).toBe(1);
  });
});

describe('engine: death', () => {
  it('stabilises after three successes and wakes after 1d4 hours of game time', () => {
    const t = new Sim(ARTIFICER, undefined, faces({ sides: 4, face: 3 }));
    t.do({ type: 'damage', amount: 59 });
    // Out of combat each death save stands for a turn: six seconds apiece.
    for (let i = 0; i < 3; i++) t.do({ type: 'deathSave', natural: 15 });
    expect(t.s.clock.now).toBe(CLOCK_START + 18);
    expect(t.s.death.stable).toBe(true);
    expect(t.s.death.wakesAt).toBe(CLOCK_START + 18 + 3 * HOUR);
    t.do({ type: 'advance', seconds: 3 * HOUR - 1 });
    expect(t.s.hp).toBe(0);
    t.do({ type: 'advance', seconds: 1 });
    expect(t.s.hp).toBe(1);
    expect(t.s.conditions.map(c => c.id)).toEqual(['prone']);
  });
  it('dies on massive damage', () => {
    const t = artificer();
    t.do({ type: 'damage', amount: 59 + 59 });
    expect(t.s.death.dead).toBe(true);
    expect(t.refuse({ type: 'heal', amount: 5 })).toMatch(/dead/);
  });
});

describe('engine: rests', () => {
  it('short rest takes an hour and opens hit-die spending', () => {
    const t = new Sim(BARD, undefined, faces({ sides: 8, face: 5 }, { sides: 8, face: 2 }, { sides: 6, face: 4 }));
    t.do({ type: 'damage', amount: 20 });
    t.do({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Cleric' });
    expect(t.refuse({ type: 'spendHitDie' })).toMatch(/short rest first/);
    t.do({ type: 'shortRest', song: BARD.songOfRest });
    expect(t.s.clock.now).toBe(CLOCK_START + HOUR);
    expect(t.s.resources['inspiration']).toBe(4);
    t.do({ type: 'spendHitDie' });
    expect(t.s.hp).toBe(18 + 5 + 2);
    t.do({ type: 'spendHitDie' });
    expect(t.s.hp).toBe(25 + 2 + 2);
    expect(t.s.hitDice).toBe(3);
    // Song of Rest: one extra d6 at the end of the rest, because Hit Dice were spent.
    t.do({ type: 'finishRest' });
    expect(t.s.hp).toBe(29 + 4);
    expect(t.s.rest).toBeNull();
  });
  it('the given Bardic Inspiration die expires after 10 minutes', () => {
    const t = bard();
    t.do({ type: 'useResource', resource: 'inspiration', use: 'give', target: 'Cleric' });
    expect(t.s.effects[0].name).toBe('Bardic Inspiration d8: Cleric');
    t.do({ type: 'advance', seconds: 10 * MINUTE });
    expect(t.s.effects).toEqual([]);
  });
  it('long rest: once per 24 hours, needs 1 HP, recovers half hit dice', () => {
    const t = artificer();
    t.s.hitDice = 1;
    t.do({ type: 'damage', amount: 20 });
    t.do({ type: 'longRest' });
    expect(t.s.hp).toBe(59);
    expect(t.s.hitDice).toBe(4);
    expect(t.s.clock.now).toBe(CLOCK_START + 8 * HOUR);
    const r = apply(ARTIFICER, t.s, { type: 'longRest' });
    expect(r.code).toBe('long-rest-too-soon');
    t.do({ type: 'advance', seconds: 16 * HOUR - 1 });
    expect(t.refuse({ type: 'longRest' })).toMatch(/24 hours/);
    t.do({ type: 'advance', seconds: 1 });
    t.do({ type: 'longRest' });
    expect(t.s.clock.now).toBe(CLOCK_START + DAY + 8 * HOUR);
  });
  it('prepared spells change only right after a long rest (or in edit mode)', () => {
    const t = artificer();
    expect(apply(ARTIFICER, t.s, { type: 'togglePrepared', spell: 'Web' }).code).toBe('prepare-window');
    t.do({ type: 'togglePrepared', spell: 'Web', force: true });
    expect(t.s.prepared).not.toContain('Web');
    t.do({ type: 'longRest' });
    t.do({ type: 'togglePrepared', spell: 'Web' });
    expect(t.s.prepared).toContain('Web');
    expect(t.refuse({ type: 'togglePrepared', spell: 'Shield' })).toMatch(/can’t be prepared/);
  });
});

describe('engine: Eldritch Cannon', () => {
  it('builds free once, then with a slot, and lasts one hour', () => {
    const t = artificer();
    expect(t.refuse({ type: 'buildCannon', form: 'ballista' })).toMatch(/smith’s or woodcarver’s tools/);
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'smiths' });
    t.do({ type: 'buildCannon', form: 'ballista' });
    expect(t.s.cannon).toMatchObject({ hp: 35, endsAt: CLOCK_START + HOUR });
    expect(t.s.resources['cannon-free']).toBe(0);
    expect(t.refuse({ type: 'buildCannon', form: 'flame' })).toMatch(/one cannon/);
    t.do({ type: 'advance', seconds: HOUR });
    expect(t.s.cannon).toBeNull();
    t.do({ type: 'buildCannon', form: 'protector' });
    expect(t.s.slots).toEqual([3, 3]);
  });
  it('protector temp HP for Cannon and Artificer, damage through temp HP, destruction', () => {
    const t = artificer();
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'smiths' });
    t.do({ type: 'buildCannon', form: 'protector', size: 'tiny' });
    t.do({ type: 'activateCannon', protect: { amount: 7, self: true } });
    expect(t.s.cannon!.temp).toBe(7);
    expect(t.s.temp).toBe(7);
    t.do({ type: 'damageCannon', amount: 10 });
    expect(t.s.cannon!.hp).toBe(32);
    t.do({ type: 'healCannon', amount: 9 });
    expect(t.s.cannon!.hp).toBe(35);
    t.do({ type: 'stow', hand: 'left' });
    t.do({ type: 'equip', hand: 'left', item: 'cannon' });
    t.do({ type: 'damageCannon', amount: 40 });
    expect(t.s.cannon).toBeNull();
    expect(t.s.hands.left).toBeNull();
  });
  it('activation needs Artificer within 60 ft and a bonus action', () => {
    const t = artificer();
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'smiths' });
    t.do({ type: 'buildCannon', form: 'ballista' });
    t.fight();
    t.do({ type: 'activateCannon', move: true });
    expect(t.refuse({ type: 'activateCannon' })).toMatch(/bonus action is already used/);
    t.do({ type: 'cannonRange', inRange: false });
    t.nextTurn();
    expect(t.refuse({ type: 'activateCannon' })).toMatch(/within 60 ft/);
  });
});

describe('engine: hands and inventory', () => {
  it('uses the free draw and free stow house rule for Artificer', () => {
    const t = artificer().fight();
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'thieves' });
    expect(t.refuse({ type: 'stow', hand: 'right' })).toMatch(/free item stow is used/);
    t.do({ type: 'stow', hand: 'right', via: 'action' });
    expect(t.s.combat!.action).toBe(true);
  });
  it('uses the single object interaction for Bard', () => {
    const t = bard().fight();
    t.do({ type: 'stow', hand: 'right' });
    expect(t.refuse({ type: 'equip', hand: 'right', item: 'dagger' })).toMatch(/object interaction is used/);
  });
  it('two-handed items need both hands and fill both', () => {
    const t = artificer();
    expect(t.refuse({ type: 'equip', hand: 'left', item: 'crossbow' })).toMatch(/Both hands/);
    t.do({ type: 'stow', hand: 'left' });
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'left', item: 'crossbow' });
    expect(t.s.hands).toEqual({ left: 'crossbow', right: 'crossbow' });
    expect(ac(ARTIFICER, t.s)).toBe(17);
    t.do({ type: 'stow', hand: 'right' });
    expect(t.s.hands).toEqual({ left: null, right: null });
  });
  it('attacks need the weapon in hand and spend ammunition', () => {
    const t = artificer().fight();
    expect(t.refuse({ type: 'attack', attack: 'crossbow' })).toMatch(/Draw/);
    const w = bard().fight();
    w.do({ type: 'stow', hand: 'right' });
    w.nextTurn();
    w.do({ type: 'equip', hand: 'right', item: 'hand-crossbow' });
    w.do({ type: 'attack', attack: 'hand-crossbow' });
    expect(w.s.resources['bolts']).toBe(19);
    expect(w.s.ammoFired['bolts']).toBe(1);
  });
  it('removing an inventory item empties the hand holding it', () => {
    const t = artificer();
    t.do({ type: 'removeItem', id: 'gear-wand' });
    expect(t.s.hands.right).toBeNull();
  });
  it('custom items become hand options', () => {
    const t = artificer();
    t.do({ type: 'addItem', name: 'Torch', notes: '' });
    t.do({ type: 'stow', hand: 'right' });
    const id = t.s.inventory.at(-1)!.id;
    t.do({ type: 'equip', hand: 'right', item: `inventory:${id}` });
    expect(t.s.hands.right).toBe(`inventory:${id}`);
  });
});

describe('engine: Bard', () => {
  it('Mantle of Inspiration spends inspiration and can include Bard', () => {
    const t = bard();
    t.do({ type: 'useResource', resource: 'inspiration', use: 'mantle', includeSelf: true });
    expect(t.s.resources['inspiration']).toBe(3);
    expect(t.s.temp).toBe(8);
  });
  it('Enthralling Performance takes a minute and charms for an hour', () => {
    const t = bard();
    t.do({ type: 'useResource', resource: 'enthral', use: 'perform' });
    expect(t.s.clock.now).toBe(CLOCK_START + MINUTE);
    expect(t.s.effects[0].endsAt).toBe(CLOCK_START + MINUTE + HOUR);
    expect(t.refuse({ type: 'useResource', resource: 'enthral', use: 'perform' })).toMatch(/short or long rest/);
  });
  it('sanity is a house-rule track from 5 + WIS', () => {
    const t = bard();
    expect(nums(BARD).sanityMax).toBe(6);
    expect(t.s.sanity).toBe(6);
    t.do({ type: 'setSanity', value: 0 });
    expect(t.last.notice).toMatch(/Tell your DM/);
    expect(new Sim(ARTIFICER).refuse({ type: 'setSanity', value: 2 })).toMatch(/doesn’t track/);
  });
  it('recovers half the bolts fired after a minute of searching', () => {
    const t = bard().fight();
    t.do({ type: 'stow', hand: 'right' });
    t.nextTurn();
    t.do({ type: 'equip', hand: 'right', item: 'hand-crossbow' });
    for (let i = 0; i < 5; i++) { t.do({ type: 'attack', attack: 'hand-crossbow' }); t.nextTurn(); }
    t.do({ type: 'endTurn' });
    t.do({ type: 'endCombat' });
    expect(t.last.notice).toMatch(/5 bolts/);
    const before = t.s.clock.now;
    t.do({ type: 'recoverAmmo', resource: 'bolts' });
    expect(t.s.resources['bolts']).toBe(17);
    expect(t.s.clock.now).toBe(before + MINUTE);
  });
});

describe('engine: Magical Tinkering', () => {
  it('needs tools in hand and keeps at most INT-mod objects', () => {
    const t = artificer();
    expect(t.refuse({ type: 'tinker', text: 'a glowing button' })).toMatch(/tools in hand/);
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'tinkers' });
    for (const x of ['a', 'b', 'c', 'd', 'e']) t.do({ type: 'tinker', text: x });
    expect(t.s.tinkered.map(x => x.text)).toEqual(['b', 'c', 'd', 'e']);
  });
});

describe('engine: audit fixes', () => {
  it('Song of Rest adds nothing when no Hit Die was spent', () => {
    const t = new Sim(BARD, undefined, faces({ sides: 6, face: 6 }));
    t.do({ type: 'damage', amount: 5 });
    t.do({ type: 'shortRest', song: BARD.songOfRest });
    t.do({ type: 'finishRest' });
    expect(t.s.hp).toBe(BARD.hpMax - 5);
  });
  it('a death save counts flat save bonuses (Cloak of Protection) but nat 1 is still two failures', () => {
    const t = new Sim(BARD);
    t.fight();
    t.do({ type: 'damage', amount: BARD.hpMax });
    t.nextTurn();
    t.do({ type: 'deathSave', natural: 9 });
    expect(t.s.death.s).toBe(1);
    expect(t.s.death.f).toBe(0);
    t.nextTurn();
    t.do({ type: 'deathSave', natural: 1 });
    expect(t.s.death.f).toBe(2);
  });
  it('donning or doffing the shield costs an action, even with the free draw/stow house rule', () => {
    const t = new Sim(ARTIFICER);
    t.fight();
    expect(t.refuse({ type: 'stow', hand: 'left' })).toMatch(/takes an action/);
    t.do({ type: 'stow', hand: 'left', via: 'action' });
    expect(t.s.combat!.action).toBe(true);
    expect(t.s.combat!.stow).toBe(false);
  });
  it('casting a spell with a verbal component while hidden reveals you', () => {
    const t = new Sim(ARTIFICER);
    t.fight();
    t.do({ type: 'setHidden', hidden: true });
    t.do({ type: 'cast', spell: 'Thunderwave', slot: 1 });
    expect(t.s.hidden).toBe(false);
  });
  it('a readied Grease starts its timer on release, not when it is held', () => {
    const t = new Sim(ARTIFICER);
    t.fight();
    t.do({ type: 'cast', spell: 'Grease', slot: 1, readied: { trigger: 'the ogre steps into the doorway' } });
    expect(t.s.effects.find(e => e.name.startsWith('Grease'))).toBeUndefined();
    t.do({ type: 'endTurn' });
    t.do({ type: 'releaseReadied' });
    const g = t.s.effects.find(e => e.name.startsWith('Grease'));
    expect(g?.endsAt).toBe(t.s.clock.now + MINUTE);
  });
  it('Heroism on yourself grants temp HP at the start of each turn and removes them when it ends', () => {
    const t = new Sim(BARD);
    t.fight();
    t.do({ type: 'cast', spell: 'Heroism', slot: 1, target: 'self' });
    expect(t.s.temp).toBe(0);
    t.nextTurn();
    expect(t.s.temp).toBe(4);
    t.do({ type: 'damage', amount: 3 });
    expect(t.s.temp).toBe(1);
    t.nextTurn();
    expect(t.s.temp).toBe(4);
    t.do({ type: 'dropConcentration' });
    expect(t.s.temp).toBe(0);
  });
  it('temp HP from another source survive Heroism ending', () => {
    const t = new Sim(BARD);
    t.fight();
    t.do({ type: 'cast', spell: 'Heroism', slot: 1, target: 'self' });
    t.do({ type: 'gainTemp', amount: 8, source: 'Mantle of Inspiration' });
    t.nextTurn();
    expect(t.s.temp).toBe(8);
    t.do({ type: 'dropConcentration' });
    expect(t.s.temp).toBe(8);
  });
  it('climbing or swimming through difficult terrain costs 3 ft per foot', () => {
    const t = new Sim(BARD);
    t.fight();
    t.do({ type: 'move', feet: 10, terrain: 'climb-difficult' });
    expect(t.s.combat!.move).toBe(30);
  });
  it('a cannon built without legs cannot be moved', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'smiths' });
    t.do({ type: 'buildCannon', form: 'flame', legs: false });
    t.fight();
    expect(t.refuse({ type: 'activateCannon', move: true })).toMatch(/without legs/);
    t.do({ type: 'activateCannon' });
  });
  it('the dead can be returned to life by the DM', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'damage', amount: ARTIFICER.hpMax * 2 });
    expect(t.s.death.dead).toBe(true);
    t.do({ type: 'revive', hp: 1, source: 'Revivify' });
    expect(t.s.hp).toBe(1);
    expect(t.s.death.dead).toBe(false);
  });
  it('a long rest without food and water does not reduce exhaustion', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'setExhaustion', level: 2 });
    t.do({ type: 'longRest', fed: false });
    expect(t.s.exhaustion).toBe(2);
    t.do({ type: 'longRest', force: true });
    expect(t.s.exhaustion).toBe(1);
  });
  it('setPrepared swaps the list after a long rest and takes a minute per spell level', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'longRest', force: true });
    const before = t.s.clock.now;
    t.do({ type: 'setPrepared', spells: ['Cure Wounds', 'Grease', 'Web'] });
    expect(t.s.prepared).toEqual(['Cure Wounds', 'Grease', 'Web']);
    expect(t.s.clock.now - before).toBe(4 * MINUTE);
    t.do({ type: 'advance', seconds: 2 * HOUR });
    expect(t.refuse({ type: 'setPrepared', spells: ['Web'] })).toMatch(/long rest/);
  });
  it('without its armor in the satchel, AC falls back to 10 + DEX', () => {
    const t = new Sim(ARTIFICER);
    expect(ac(ARTIFICER, t.s)).toBe(19);
    t.do({ type: 'removeItem', id: 'gear-armor' });
    expect(ac(ARTIFICER, t.s)).toBe(12);
  });
  it('the cannon ignores poison and psychic damage', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'right', item: 'smiths' });
    t.do({ type: 'buildCannon', form: 'ballista' });
    t.do({ type: 'damageCannon', amount: 10, damageType: 'Poison' });
    expect(t.s.cannon!.hp).toBe(35);
    t.do({ type: 'damageCannon', amount: 10, damageType: 'fire' });
    expect(t.s.cannon!.hp).toBe(25);
  });
});
