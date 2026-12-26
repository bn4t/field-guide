import { ARTIFICER, BARD } from '../../engine/characters';
import { CharacterDef } from '../../engine/defs';
import { nums } from '../../engine/derive';
import { Action, applyAll } from '../../engine/engine';
import { CharacterState, fresh } from '../../engine/state';
import { Command, CommandContext, CommandHost, commands, find, quick, rank, remember } from './commands';

type Call = [string, ...unknown[]];

function fakeHost(): { host: CommandHost; calls: Call[] } {
  const calls: Call[] = [];
  const host: CommandHost = {
    act: a => { calls.push(['act', a]); return true; },
    roll: r => { calls.push(['roll', r]); return null; },
    toggleToken: k => { calls.push(['token', k]); },
    moveOn: (a, after) => { calls.push(['act', a]); after?.(); },
    logNote: t => { calls.push(['note', t]); },
    rollDeathSave: () => { calls.push(['deathSave']); },
    rollConcSave: () => { calls.push(['concSave']); },
    open: o => { calls.push(['open', o]); },
    go: s => { calls.push(['go', s]); },
    setSettings: p => { calls.push(['settings', p]); },
    toggleEdit: () => { calls.push(['edit']); },
    toggleHud: () => { calls.push(['hud']); },
    selectSession: n => { calls.push(['selectSession', n]); },
    undo: () => { calls.push(['undo']); },
    redo: () => { calls.push(['redo']); },
    exportToFile: async () => { calls.push(['export']); },
    importFromFile: async () => { calls.push(['import']); },
    toast: t => { calls.push(['toast', t]); },
    rollMode: { set: m => { calls.push(['mode', m]); } },
    native: null,
  };
  return { host, calls };
}

const base = (def: CharacterDef) => fresh(def, nums(def).sanityMax);

function ctx(def: CharacterDef, state: CharacterState = base(def), over: Partial<CommandContext> = {}): CommandContext {
  return {
    def, state, settings: { skin: 'system', sidebar: true, physical: false, keys: true, party: [] }, edit: false, session: null,
    rollMode: 'normal', hudOpen: false, desktop: false, ...over,
  };
}

function after(def: CharacterDef, actions: Action[], from: CharacterState = base(def)): CharacterState {
  const r = applyAll(def, from, actions);
  expect(r.ok).toBe(true);
  return r.state;
}

const byTitle = (list: Command[], title: string) => list.find(c => c.title === title);
const run = (c: Command | undefined) => { const f = fakeHost(); expect(c).toBeDefined(); c!.run(f.host); return f.calls; };

describe('quick syntax', () => {
  it('keeps dictated names intact and only offers to log the note', () => {
    const x = ctx(ARTIFICER);
    const note = 'Meet Nera at the Gilded Goose – after midnight';
    const matches = rank(commands(x), x, 'note ' + note);
    expect(matches).toHaveLength(1);
    expect(run(matches[0])).toEqual([['note', note]]);
    expect(quick(x, 'note ' + 'a'.repeat(501))[0].disabled).toContain('500');
  });

  it('-12 takes damage and previews the new HP', () => {
    const [c] = quick(ctx(ARTIFICER), '-12');
    expect(c.title).toBe('Take 12 damage');
    expect(c.group).toBe('Quick');
    expect(c.detail).toBe('59 → 47 HP');
    expect(run(c)).toEqual([['act', { type: 'damage', amount: 12 }]]);
  });

  it('accepts a real minus sign, a source and crit', () => {
    const [c] = quick(ctx(ARTIFICER), '−9 crit goblin');
    expect(c.title).toBe('Take 9 damage from goblin (critical)');
    expect(run(c)).toEqual([['act', { type: 'damage', amount: 9, source: 'goblin', crit: true }]]);
  });

  it('+7 heals', () => {
    const hurt = after(ARTIFICER, [{ type: 'damage', amount: 20 }]);
    const [c] = quick(ctx(ARTIFICER, hurt), '+7');
    expect(c.title).toBe('Heal 7 HP');
    expect(c.detail).toBe('39 → 46 HP');
    expect(run(c)).toEqual([['act', { type: 'heal', amount: 7 }]]);
  });

  it('t8 and temp 8 grant temporary HP', () => {
    for (const q of ['t8', 'temp 8', '+8 temp']) {
      const [c] = quick(ctx(ARTIFICER), q);
      expect(c.title).toBe('Gain 8 temporary HP');
      expect(run(c)).toEqual([['act', { type: 'gainTemp', amount: 8 }]]);
    }
  });

  it('2d6+3 rolls the spec', () => {
    const [c] = quick(ctx(ARTIFICER), '2d6+3');
    expect(c.title).toBe('Roll 2d6+3');
    const calls = run(c);
    expect(calls[0][0]).toBe('roll');
    expect(calls[0][1]).toMatchObject({ spec: '2d6+3', label: '2d6+3' });
  });

  it('+1h and wait 10 min advance time', () => {
    expect(run(quick(ctx(ARTIFICER), '+1h')[0])).toEqual([['act', { type: 'advance', seconds: 3600, reason: 'waiting' }]]);
    expect(run(quick(ctx(ARTIFICER), 'wait 10 min')[0])).toEqual([['act', { type: 'advance', seconds: 600, reason: 'waiting' }]]);
  });

  it('time can’t be skipped in combat', () => {
    const fight = after(ARTIFICER, [{ type: 'startCombat' }]);
    expect(quick(ctx(ARTIFICER, fight), '+10 min')[0].disabled).toMatch(/combat/i);
  });

  it('adv and dis set the next roll mode', () => {
    expect(run(quick(ctx(ARTIFICER), 'adv')[0])).toEqual([['mode', 'advantage']]);
    expect(run(quick(ctx(ARTIFICER), 'dis')[0])).toEqual([['mode', 'disadvantage']]);
  });

  it('ds is only available at 0 HP', () => {
    expect(quick(ctx(ARTIFICER), 'ds')[0].disabled).toBeTruthy();
    const down = after(ARTIFICER, [{ type: 'damage', amount: 59 }]);
    const [c] = quick(ctx(ARTIFICER, down), 'ds');
    expect(c.disabled).toBeUndefined();
    expect(run(c)).toEqual([['deathSave']]);
  });

  it('ignores ordinary words', () => {
    expect(quick(ctx(ARTIFICER), 'stealth')).toEqual([]);
    expect(quick(ctx(ARTIFICER), '')).toEqual([]);
  });
});

describe('rolls', () => {
  it('r stealth and a bare skill name roll the skill', () => {
    for (const q of ['r stealth', 'stealth', 'Stealth']) {
      const [c] = find(ctx(ARTIFICER), q);
      expect(c.title).toBe('Roll Stealth');
      const calls = run(c);
      expect(calls[0][1]).toMatchObject({ label: 'Stealth', spec: '1d20+2', mode: 'normal' });
    }
  });

  it('includes initiative-only effects in HUD combat start and palette initiative', () => {
    const state = after(ARTIFICER, [{ type: 'addEffect', name: 'Ambush', seconds: 60,
      mods: { adv: ['initiative'], dice: [{ on: ['initiative'], add: '1d4' }] } }]);
    const list = commands(ctx(ARTIFICER, state));
    for (const id of ['combat:start', 'roll:init']) {
      const calls = run(list.find(c => c.id === id));
      expect(calls.find(c => c[0] === 'roll')?.[1]).toMatchObject({ mode: 'advantage', spec: '1d20+2+1d4' });
    }
  });

  it('a condition’s disadvantage applies to the roll', () => {
    const poisoned = after(ARTIFICER, [{ type: 'toggleCondition', condition: 'poisoned' }]);
    const c = byTitle(commands(ctx(ARTIFICER, poisoned)), 'Roll Perception');
    expect(run(c)[0][1]).toMatchObject({ mode: 'disadvantage' });
  });

  it('every save is listed', () => {
    const list = commands(ctx(BARD));
    for (const name of ['Strength', 'Dexterity', 'Constitution', 'Intelligence', 'Wisdom', 'Charisma']) expect(byTitle(list, `Roll ${name} save`)).toBeDefined();
  });
});

describe('spells', () => {
  it('casts at the lowest available slot', () => {
    const tired = after(ARTIFICER, [{ type: 'editSlots', level: 1, value: 0 }]);
    const c = byTitle(commands(ctx(ARTIFICER, tired)), 'Cast Shield');
    expect(c?.disabled).toBeUndefined();
    expect(c?.detail).toContain('2nd slot');
    expect(run(c)).toEqual([['act', { type: 'cast', spell: 'Shield', slot: 2 }]]);
  });

  it('dims a spell with no slot left', () => {
    const empty = after(ARTIFICER, [{ type: 'editSlots', level: 1, value: 0 }, { type: 'editSlots', level: 2, value: 0 }]);
    expect(byTitle(commands(ctx(ARTIFICER, empty)), 'Cast Shield')?.disabled).toMatch(/slots? left/);
  });

  it('dims a spell that isn’t prepared', () => {
    const state = { ...base(ARTIFICER), prepared: [] };
    expect(byTitle(commands(ctx(ARTIFICER, state)), 'Cast Web')?.disabled).toMatch(/prepared/);
  });

  it('dims Shield once the reaction is used', () => {
    const used = after(ARTIFICER, [{ type: 'startCombat' }, { type: 'startTurn' }, { type: 'cast', spell: 'Shield' }]);
    expect(byTitle(commands(ctx(ARTIFICER, used)), 'Cast Shield')?.disabled).toMatch(/reaction/i);
  });

  it('follows the bonus-action spell rule', () => {
    const s = after(BARD, [{ type: 'startCombat' }, { type: 'startTurn' }, { type: 'cast', spell: 'Healing Word' }]);
    const list = commands(ctx(BARD, s));
    expect(byTitle(list, 'Cast Shatter')?.disabled).toMatch(/bonus-action spell/);
    expect(byTitle(list, 'Cast Vicious Mockery')?.disabled).toBeUndefined();
  });
});

describe('ranking', () => {
  it('prefix matches put spells first out of combat', () => {
    const list = find(ctx(ARTIFICER), 'sh');
    expect(list[0].group).toBe('Spells');
    expect(list.slice(0, 2).map(c => c.title).sort()).toEqual(['Cast Shatter', 'Cast Shield']);
  });

  it('boosts recently used commands', () => {
    const c = ctx(ARTIFICER);
    const all = commands(c);
    const plain = rank(all, c, 'cast s').map(x => x.id);
    const boosted = rank(all, c, 'cast s', ['cast:shatter']).map(x => x.id);
    expect(plain[0]).not.toBe('cast:shatter');
    expect(boosted[0]).toBe('cast:shatter');
  });

  it('“rest” in combat ranks the rests above the action-token correction', () => {
    const fight = after(BARD, [{ type: 'startCombat' }, { type: 'startTurn' }, { type: 'useTurn', kind: 'action', label: 'Dash' }]);
    const list = find(ctx(BARD, fight), 'rest');
    expect(list[0].title).not.toMatch(/^Restore your/);
    expect(list.slice(0, 2).map(c => c.title).join(' · ')).toMatch(/rest/i);
  });

  it('a token correction still wins when the query asks for it', () => {
    const fight = after(BARD, [{ type: 'startCombat' }, { type: 'startTurn' }, { type: 'useTurn', kind: 'action', label: 'Dash' }]);
    expect(find(ctx(BARD, fight), 'restore action')[0].id).toBe('token:action');
  });

  it('lists recent commands first for an empty query', () => {
    const list = find(ctx(ARTIFICER), '', ['roll:skill:Stealth']);
    expect(list[0].title).toBe('Roll Stealth');
    expect(list[0].group).toBe('Recent');
  });

  it('gives every command a unique id', () => {
    for (const def of [ARTIFICER, BARD]) {
      const fight = after(def, [{ type: 'startCombat' }, { type: 'startTurn' }]);
      for (const state of [base(def), fight]) {
        const ids = commands(ctx(def, state)).map(c => c.id);
        expect(new Set(ids).size).toBe(ids.length);
      }
    }
  });

  it('remember keeps the most recent first', () => {
    const list: string[] = [];
    remember(list, 'a'); remember(list, 'b'); remember(list, 'a');
    expect(list).toEqual(['a', 'b']);
  });
});

describe('satchel', () => {
  it('swaps out the wand when both hands are full, as one switch', () => {
    const c = commands(ctx(ARTIFICER)).find(x => x.id === 'draw:hammer');
    expect(c?.disabled).toBeUndefined();
    expect(c?.detail).toMatch(/^Swap for Arcane Firearm wand/);
    expect(c?.rows.some(([k, v]) => k === 'Warning' && /\+1d8/.test(v))).toBe(true);
    expect(run(c)).toEqual([['act', { type: 'equip', hand: 'right', item: 'hammer', via: 'free', swap: true }]]);
  });

  it('Bard: switching the rapier for the dagger is the free interaction; a second switch costs the action', () => {
    const fight = after(BARD, [{ type: 'startCombat' }, { type: 'startTurn' }, { type: 'equip', hand: 'left', item: 'hand-crossbow' }]);
    const c = commands(ctx(BARD, fight)).find(x => x.id === 'draw:dagger');
    expect(c?.detail).toMatch(/Use an Object action/);
    const fresh2 = after(BARD, [{ type: 'startCombat' }, { type: 'startTurn' }]);
    const free = commands(ctx(BARD, fresh2)).find(x => x.id === 'draw:dagger');
    expect(free?.detail).toMatch(/free object interaction/);
  });

  it('does not offer worn gear or duplicates of real hand items', () => {
    const ids = commands(ctx(BARD)).filter(x => x.group === 'Satchel').map(x => x.id);
    expect(ids).toContain('draw:concertina');
    expect(ids.some(id => /inventory:.*(armor|cloak|concertina)/.test(id))).toBe(false);
  });
});

describe('structured rules data', () => {
  it('offers opportunity attacks only with melee weapons', () => {
    const ids = commands(ctx(BARD)).filter(c => c.id.endsWith(':opp')).map(c => c.id);
    expect(ids).toEqual(['attack:rapier:opp', 'attack:dagger:opp', 'attack:unarmed:opp']);
  });

  it('offers “on yourself” only for uses whose roll heals (the potion)', () => {
    const self = (def: CharacterDef) => commands(ctx(def)).filter(c => c.id.startsWith('use:') && c.title.endsWith(' on yourself')).map(c => c.id);
    expect(self(BARD)).toEqual(['use:potion:drink:drink']);
    expect(self(ARTIFICER)).toEqual([]);
  });

  it('plain ability checks include Jack of All Trades', () => {
    const str = commands(ctx(BARD)).find(c => c.id === 'roll:check:str');
    expect(str?.rows?.[0]?.[1]).toBe('+0, ability modifier + Jack of All Trades +1');
  });
});
