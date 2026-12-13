import { CLOCK_START, MINUTE } from './core';
import { importLegacy, readBackup, LEGACY_KEYS } from './legacy';

const oldArtificer = {
  level: 7, baseHp: 59, flash: 2, prepared: ['Cure Wounds', 'Web', 'Invisibility'], hp: 31, temp: 4, s1: 1, s2: 2, hd: 5, dsS: 0, dsF: 0,
  cannonType: 'protector', cannonSize: 'tiny', cannonHp: 20, cannonTemp: 3, cannonMinutes: 42, freeCannonUsed: true, withinCannonRange: false,
  conc: 'Invisibility', invisibilityTarget: 'self', concMinutes: 30, pendingConcSaveDcs: [11], concSaveDc: 13,
  elapsedMinutes: 95, timedEffects: [{ id: 't', name: 'Potion of climbing', remainingMinutes: 20 }],
  combat: true, turnActive: true, usedAction: true, usedBonus: false, usedReaction: true, moveSpent: 10, dashing: false, disengaging: false,
  shield: true, inventory: [{ id: 'gear-wand', name: 'Carved Arcane Firearm wand', quantity: 1, notes: '' }, { id: 'item-1', name: 'Rope', quantity: 1, notes: '' }],
  heldLeft: 'cannon', heldRight: 'inventory:gear-wand', conditions: ['invisible', 'poisoned'], exhaustion: 1,
  tinkeredObjects: [{ id: 'x', description: 'Glowing pebble' }], activeEffects: 'Bless from Cleric', hidden: true,
  grapplingTarget: null, readiedAction: null, readiedSpell: null,
};

describe('legacy import', () => {
  it('converts the old Artificer save', () => {
    const r = importLegacy({ [LEGACY_KEYS.artificer]: JSON.stringify(oldArtificer), [LEGACY_KEYS.active]: 'artificer' });
    const s = r.states['artificer'];
    const now = CLOCK_START + 95 * MINUTE;
    expect(s.clock.now).toBe(now);
    expect(s).toMatchObject({ hp: 31, temp: 4, hitDice: 5, slots: [1, 2], exhaustion: 1, prepared: ['Cure Wounds', 'Web', 'Invisibility'] });
    expect(s.resources).toEqual({ flash: 2, 'cannon-free': 0, bolts: 20 });
    expect(s.conc).toMatchObject({ spell: 'Invisibility', target: 'self', endsAt: now + 30 * MINUTE });
    expect(s.concSaves).toEqual([13, 11]);
    expect(s.cannon).toMatchObject({ form: 'protector', size: 'tiny', hp: 20, temp: 3, endsAt: now + 42 * MINUTE, inRange: false });
    expect(s.hands).toEqual({ left: 'cannon', right: 'wand' });
    expect(s.conditions.map(c => c.id).sort()).toEqual(['invisible', 'poisoned']);
    expect(s.conditions.find(c => c.id === 'invisible')!.source).toBe('spell:Invisibility');
    expect(s.effects.map(e => e.name)).toEqual(['Potion of climbing', 'Shield']);
    expect(s.combat).toMatchObject({ turn: true, action: true, reaction: true, move: 10 });
    expect(s.tinkered.map(t => t.text)).toEqual(['Glowing pebble']);
    expect(s.notes).toMatch(/Bless from Cleric/);
    expect(r.active).toBe('artificer');
  });
  it('converts old sheets for Bard', () => {
    const sheets = { bard: { hp: 20, temp: 0, slots: [2, 3, 1], res: { inspiration: 1, enthral: 0, potion: 3, bolts: 12, kit: 9 }, hd: 3, sanity: 4, fired: { bolts: 4 }, dsS: 0, dsF: 0, conc: 'Hypnotic Pattern', concDcs: [10], conditions: ['Prone'], notes: 'Owes Vex 5 gp' } };
    const r = importLegacy({ [LEGACY_KEYS.sheets]: JSON.stringify(sheets) });
    const s = r.states['bard'];
    expect(s).toMatchObject({ hp: 20, slots: [2, 3, 1], hitDice: 3, sanity: 4, notes: 'Owes Vex 5 gp' });
    expect(s.resources).toEqual({ inspiration: 1, enthral: 0, potion: 3, bolts: 12, kit: 9 });
    expect(s.ammoFired).toEqual({ bolts: 4 });
    expect(s.conc!.spell).toBe('Hypnotic Pattern');
    expect(s.concSaves).toEqual([10]);
    expect(s.conditions).toEqual([{ id: 'prone', endsAt: null }]);
  });
  it('imports history and dice stats', () => {
    const r = importLegacy({
      [LEGACY_KEYS.history]: JSON.stringify([{ id: 1731000000000, time: '20:15', description: 'Cast Web' }, { id: 1730000000000, time: '20:01', description: 'Combat started' }]),
      [LEGACY_KEYS.dice]: JSON.stringify({ 20: Array(20).fill(1), 7: [1] }),
    });
    expect(r.journals['artificer'].entries.map(e => e.text)).toEqual(['[20:01] Combat started', '[20:15] Cast Web']);
    expect(Object.keys(r.dice['artificer'])).toEqual(['20']);
  });
  it('survives corrupt legacy values', () => {
    const r = importLegacy({ [LEGACY_KEYS.artificer]: '{not json', [LEGACY_KEYS.sheets]: JSON.stringify({ ghost: {} }) });
    expect(r.states).toEqual({});
    expect(r.notes.join(' ')).toMatch(/Skipped unknown sheet/);
  });
});

describe('backup files', () => {
  it('recognises new bundles, old exports and storage dumps', () => {
    const bard = JSON.stringify({ v: 1, id: 'bard', hp: 25 });
    expect(readBackup(JSON.stringify({ app: 'field-guide', kind: 'bundle', version: 1, data: { 'fg.state.bard': bard, bad: 3 } }))).toEqual({ kind: 'bundle', data: { 'fg.state.bard': bard } });
    expect(readBackup(JSON.stringify({ app: 'field-guide', kind: 'bundle', version: 1, data: { 'fg.state.bard': '{}' } }))).toBeNull();
    expect(readBackup(JSON.stringify({ app: 'field-guide', version: 2, state: { hp: 3 } }))!.data[LEGACY_KEYS.artificer]).toBe('{"hp":3}');
    expect(readBackup(JSON.stringify({ 'sheets-v1': '{}', other: 'x' }))!.kind).toBe('storage-dump');
    expect(readBackup('[]')).toBeNull();
    expect(readBackup('nope')).toBeNull();
    expect(readBackup(JSON.stringify({ hello: 'world' }))).toBeNull();
  });
});
