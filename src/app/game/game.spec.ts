import { TestBed } from '@angular/core/testing';
import { Game } from './game';
import { KvStore } from '../platform/kv-store';
import { CLOCK_START, HOUR } from '../../engine/core';
import { ARTIFICER, BARD } from '../../engine/characters';

/** jsdom without a URL has no localStorage: a small in-memory one. */
class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length(): number { return this.m.size; }
  clear(): void { this.m.clear(); }
  getItem(k: string): string | null { return this.m.get(k) ?? null; }
  key(i: number): string | null { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string): void { this.m.delete(k); }
  setItem(k: string, v: string): void { this.m.set(k, String(v)); }
}
if (typeof globalThis.localStorage === 'undefined') Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true });

function setup(seed: Record<string, string> = {}): Game {
  localStorage.clear();
  for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({});
  const game = TestBed.inject(Game);
  TestBed.tick();
  return game;
}

describe('Game service', () => {
  afterEach(() => localStorage.clear());

  it('returns to the exact board after wiki lookups without spending combat resources', () => {
    const g = setup();
    g.switchCharacter(BARD.id);
    g.act({ type: 'startCombat' });
    g.act({ type: 'startTurn' });
    const state = g.state();
    g.openSpell('Healing Word');
    g.go('wiki');
    expect(g.board()).toBe('spells');
    g.navigate('back');
    expect(g.screen()).toBe('spells');
    expect(g.selectedSpell()).toBe('Healing Word');
    g.navigate('forward');
    expect(g.screen()).toBe('wiki');
    g.navigate('back');
    g.go('checks');
    expect(g.forwardStack()).toEqual([]);
    expect(g.state()).toBe(state);
    g.startSession();
    expect(g.selectedSpell()).toBeNull();
    expect(g.backStack()).toEqual([]);
  });

  it('starts with Artificer fresh at 08:00 on day 1', () => {
    const g = setup();
    expect(g.def().id).toBe(ARTIFICER.id);
    expect(g.state().hp).toBe(ARTIFICER.hpMax);
    expect(g.now()).toBe(CLOCK_START);
  });

  it('applies actions, journals them and undoes/redoes', () => {
    const g = setup();
    expect(g.damage(12)).toBe(true);
    expect(g.state().hp).toBe(47);
    expect(g.canUndo()).toBe(true);
    expect(g.journal().entries.some(e => e.kind === 'hp')).toBe(true);
    expect(g.session()?.n).toBe(1);
    g.undo();
    expect(g.state().hp).toBe(59);
    expect(g.canRedo()).toBe(true);
    g.redo();
    expect(g.state().hp).toBe(47);
  });

  it('keeps notes edited after an action or its undo', () => {
    const g = setup();
    g.damage(12);
    g.act({ type: 'setNotes', text: 'Find Ranger' });
    g.undo();
    expect(g.state()).toMatchObject({ hp: 59, notes: 'Find Ranger' });
    g.act({ type: 'setNotes', text: 'Found Ranger' });
    g.redo();
    expect(g.state()).toMatchObject({ hp: 47, notes: 'Found Ranger' });
  });

  it('does not roll back changes made in the other window', () => {
    const g = setup();
    g.damage(12);
    g.heal(3);
    g.undo();
    TestBed.tick();
    window.dispatchEvent(new StorageEvent('storage', { key: 'fg.state.artificer', newValue: JSON.stringify({ ...g.state(), hp: 28 }) }));
    expect(g.state().hp).toBe(28);
    expect(g.canUndo()).toBe(false);
    expect(g.canRedo()).toBe(false);
  });

  it('includes the other window’s cast when damage arrives before its journal event', () => {
    const g = setup();
    g.startSession('Test');
    const state = 'fg.state.artificer', journal = 'fg.journal.artificer';
    const actor = setup(TestBed.inject(KvStore).all());
    actor.act({ type: 'cast', spell: 'Web', slot: 2 });
    const written = TestBed.inject(KvStore).all();
    expect(JSON.parse(written[state]).conc.spell).toBe('Web');

    const other = setup();
    localStorage.setItem(state, written[state]);
    localStorage.setItem(journal, written[journal]);
    const queue = (key: string) => {
      const e = new StorageEvent('storage', { key, newValue: written[key] });
      Object.defineProperty(e, 'storageArea', { value: localStorage });
      window.dispatchEvent(e);
    };
    queue(state);
    other.damage(24);
    queue(journal);
    expect(other.state().concSaves).toEqual([12]);
    const entries = other.journal().entries.map(e => e.text);
    expect(entries.some(t => t.includes('Cast Web'))).toBe(true);
    expect(entries.at(-1)).toContain('Took 24 damage');
  });

  it('a refused action changes nothing and shows a toast', () => {
    const g = setup();
    const before = g.state();
    expect(g.act({ type: 'endTurn' })).toBe(false);
    expect(g.state()).toBe(before);
    expect(g.toasts().at(-1)?.tone).toBe('bad');
    expect(g.canUndo()).toBe(false);
  });

  it('persists state per character and survives a reload', () => {
    const g = setup();
    g.damage(10);
    TestBed.tick();
    const saved = localStorage.getItem(`fg.state.${ARTIFICER.id}`);
    expect(saved).toBeTruthy();
    const seed: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; seed[k] = localStorage.getItem(k)!; }
    const again = setup(seed);
    expect(again.state().hp).toBe(49);
  });

  it('keeps a failed save visible through unrelated writes and retries on export', () => {
    const g = setup();
    const key = 'fg.state.artificer';
    const write = localStorage.setItem.bind(localStorage);
    const storage = vi.spyOn(Object.getPrototypeOf(localStorage), 'setItem').mockImplementation((k, v) => {
      if (k === key) throw new DOMException('Full', 'QuotaExceededError');
      write(String(k), String(v));
    });
    try {
      g.damage(9);
      TestBed.tick();
      g.setSettings({ physical: true });
      TestBed.tick();
      expect(g.saveFailed()).toBe(true);
      expect(JSON.parse(localStorage.getItem(key)!).hp).toBe(59);
      expect(JSON.parse(JSON.parse(g.exportBundle()).data[key]).hp).toBe(50);
    } finally { storage.mockRestore(); }
    g.exportBundle();
    expect(g.saveFailed()).toBe(false);
    expect(JSON.parse(localStorage.getItem(key)!).hp).toBe(50);
  });

  it('switches characters with separate state and an empty undo stack', () => {
    const g = setup();
    g.damage(5);
    g.switchCharacter(BARD.id);
    expect(g.def().id).toBe(BARD.id);
    expect(g.state().hp).toBe(BARD.hpMax);
    expect(g.canUndo()).toBe(false);
    expect(g.stateOf(ARTIFICER.id).hp).toBe(54);
  });

  it('toggles turn tokens: spend, then give back', () => {
    const g = setup();
    g.act({ type: 'startCombat' });
    g.act({ type: 'startTurn' });
    g.toggleToken('action');
    expect(g.state().combat!.action).toBe(true);
    g.toggleToken('action');
    expect(g.state().combat!.action).toBe(false);
  });

  it.each(['finishRest', 'advance', 'startCombat'] as const)('waits for a real Song of Rest die before %s and undoes both together', type => {
    const g = setup();
    g.switchCharacter(BARD.id);
    g.setSettings({ physical: true });
    g.damage(20);
    g.act({ type: 'shortRest', song: 'd6' });
    expect(g.act({ type: 'spendHitDie', face: 3.2 })).toBe(false);
    expect(g.act({ type: 'spendHitDie', face: 8 })).toBe(true);
    const before = g.state();
    expect(before.hp).toBe(28);
    const next = vi.fn();
    const action = type === 'advance' ? { type, seconds: 60 } as const : { type };
    g.moveOn(action, next);
    expect(g.pendingPhysical()?.spec).toBe('d6');
    g.skipPhysical();
    expect(g.state()).toBe(before);
    g.moveOn(action, next);
    expect(g.submitPhysical('=4')).toBe(false);
    expect(g.submitPhysical('7')).toBe(false);
    expect(next).not.toHaveBeenCalled();
    expect(g.submitPhysical('4')).toBe(true);
    expect(next).toHaveBeenCalledOnce();
    expect(g.state()).toMatchObject({ hp: 32, rest: null });
    expect(!!g.combat()).toBe(type === 'startCombat');
    expect(g.now()).toBe(before.clock.now + (type === 'advance' ? 60 : 0));
    expect(g.tray()).toHaveLength(2);
    expect(g.lastRoll()).toMatchObject({ total: 4, physical: true });
    g.undo();
    expect(g.state()).toEqual(before);
  });

  it('lets the other window edit notes during a physical roll without breaking Undo', () => {
    const g = setup();
    g.damage(7);
    g.roll({ label: 'Stealth', spec: '1d20+2' }, true);
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'fg.state.artificer', newValue: JSON.stringify({ ...g.state(), notes: 'Nera' }),
    }));
    expect(g.submitPhysical('14')).toBe(true);
    g.undo();
    expect(g.state()).toMatchObject({ hp: 59, notes: 'Nera' });
  });

  it('physical dice: asks for faces, then feeds the result to the follow-up', () => {
    const g = setup();
    g.setSettings({ physical: true });
    let got = 0;
    expect(g.roll({ label: 'Stealth', spec: '1d20+2', then: r => (got = r.total) })).toBeNull();
    expect(g.pendingPhysical()?.label).toBe('Stealth');
    expect(g.submitPhysical('25')).toBe(false);
    expect(g.submitPhysical('=')).toBe(false);
    expect(g.submitPhysical('14')).toBe(true);
    expect(got).toBe(16);
    expect(g.lastRoll()?.physical).toBe(true);
    expect(g.pendingPhysical()).toBeNull();
  });

  it('previews and commits only whole faces, and never asks for faces on fixed damage', () => {
    const g = setup();
    g.setSettings({ physical: true });
    expect(g.roll({ label: 'Unarmed', spec: '1' })?.total).toBe(1);
    g.roll({ label: 'Damage', spec: '1d10+1d8+3', crit: true });
    for (const invalid of ['1e1 2 3 4', '1.0 2 3 4', '1 2 3 9', '=99999999999999999']) {
      expect(g.submitPhysical(invalid)).toBe(false);
    }
    expect(g.lastRoll()?.total).toBe(1);
    expect(g.submitPhysical('9, 10, 7, 8')).toBe(true);
    expect(g.lastRoll()).toMatchObject({ total: 37, crit: true, physical: true });
  });

  it('keeps session rolls across a restart, including physical roll context and the round', () => {
    const g = setup();
    g.act({ type: 'startCombat' });
    g.act({ type: 'startTurn' });
    g.roll({ label: 'To hit', spec: 'd20+5', mode: 'advantage' }, true);
    g.submitPhysical('8 20');
    g.roll({ label: 'Damage', spec: '1d8+4', crit: true }, true);
    g.submitPhysical('=19');
    TestBed.tick();
    const loaded = setup(TestBed.inject(KvStore).all());
    expect(loaded.tray()).toMatchObject([
      { label: 'Damage', round: 1, total: 19, physical: true, crit: true },
      { label: 'To hit', round: 1, total: 25, nat: 20, spec: 'd20+5', mode: 'advantage' },
    ]);
    loaded.startSession('Elsewhere');
    expect(loaded.tray()).toEqual([]);
    for (let i = 0; i < 24; i++) loaded.roll({ label: 'Roll ' + i, spec: 'd20' });
    expect(loaded.tray()).toHaveLength(20);
    expect(loaded.tray().at(-1)?.label).toBe('Roll 4');
    loaded.selectSession(1);
    expect(loaded.tray()).toEqual(g.tray());
  });

  it('keeps the attack through a HUD HP edit, drops unsafe undo, and stops at a turn change', () => {
    const g = setup();
    g.act({ type: 'startCombat' });
    g.act({ type: 'startTurn' });
    g.act({ type: 'cast', spell: 'Fire Bolt' });
    const key = 'spell:Fire Bolt';
    g.resolving.set({ key });
    g.roll({ label: 'To hit', spec: 'd20+7', card: { key, step: 'hit' }, undoAction: 'cast' }, true);
    expect(g.physicalUndo()).toBe('cast');
    const update = (state: unknown) => window.dispatchEvent(new StorageEvent('storage', {
      key: 'fg.state.artificer', newValue: JSON.stringify(state),
    }));
    update({ ...g.state(), hp: 55 });
    expect(g.physicalUndo()).toBeFalsy();
    g.undoPhysical();
    expect(g.state().hp).toBe(55);
    expect(g.submitPhysical('16')).toBe(true);
    expect(g.resolving()?.hit?.total).toBe(23);
    g.roll({ label: 'Damage', spec: '1d8', card: { key, step: 'damage' } }, true);
    update({ ...g.state(), combat: { ...g.combat(), turn: false } });
    expect(g.pendingPhysical()).toBeNull();
    expect(g.resolving()).toBeNull();
  });

  it('protects the pending death save and requires the natural face, including a bonus die', () => {
    const g = setup();
    g.damage(60);
    g.act({ type: 'startCombat' });
    g.rollDeathSave(true);
    expect(g.pendingPhysical()).toBeNull();
    g.act({ type: 'startTurn' });
    g.act({ type: 'addEffect', name: 'Bless', seconds: 60, mods: { dice: [{ on: ['save'], add: '1d4' }] } });
    expect(g.act({ type: 'endTurn' })).toBe(false);
    g.rollDeathSave(true);
    g.roll({ label: 'Accidental roll', spec: '1d8' });
    expect(g.pendingPhysical()?.spec).toBe('1d20+1d4');
    expect(g.submitPhysical('=20')).toBe(false);
    expect(g.submitPhysical('20')).toBe(false);
    expect(g.submitPhysical('20 1')).toBe(true);
    expect(g.state().hp).toBe(1);
    expect(g.deathSaveDue()).toBe(false);
    expect(g.act({ type: 'endTurn' })).toBe(true);
  });

  it('cancels physical entry on undo and clears follow-ups at a session boundary', () => {
    const g = setup();
    g.setSettings({ physical: true });
    g.damage(1);
    g.resolving.set({ key: 'spell:heal', target: 'self' });
    g.roll({ label: 'Heal', spec: '1d8', then: r => g.heal(r.total) });
    g.undo();
    expect(g.submitPhysical('5')).toBe(false);
    expect(g.resolving()).toBeNull();
    g.redo();
    expect(g.resolving()?.target).toBe('self');
    g.startSession('Another day');
    expect(g.resolving()).toBeNull();
  });

  it('rolls a concentration save against the pending DC', () => {
    const g = setup();
    g.setSettings({ physical: true });
    g.act({ type: 'cast', spell: 'Web', slot: 2 });
    g.damage(30);
    expect(g.state().concSaves).toEqual([15]);
    g.rollConcSave();
    g.submitPhysical('8'); // 8 + 6 = 14 < 15
    expect(g.state().conc).toBeNull();
  });

  it('reserves the tray mode for the next d20, even with intervening damage dice', () => {
    const g = setup();
    g.rollMode.set('advantage');
    g.roll({ label: 'Damage', spec: '2d6' });
    expect(g.rollMode()).toBe('advantage');
    g.setSettings({ physical: true });
    g.roll({ label: 'Damage', spec: '1d6' });
    expect(g.submitPhysical('3')).toBe(true);
    g.roll({ label: 'Check', spec: 'd20+3' });
    expect(g.submitPhysical('4 17')).toBe(true);
    expect(g.lastRoll()?.total).toBe(20);
    expect(g.rollMode()).toBe('normal');
  });

  it('discards pending rolls, mode and notifications on a character switch', () => {
    const g = setup();
    g.damage(12);
    g.setSettings({ physical: true });
    g.rollMode.set('advantage');
    g.roll({ label: 'Healing', spec: '1d8', then: r => g.heal(r.total) });
    g.switchCharacter(BARD.id);
    expect(g.pendingPhysical()).toBeNull();
    expect(g.rollMode()).toBe('normal');
    expect(g.toasts()).toEqual([]);
  });

  it('exports a bundle and restores it', async () => {
    const g = setup();
    g.damage(20);
    g.setSettings({ skin: 'dark', party: ['Ranger'] });
    const bundle = g.exportBundle();
    g.heal(20);
    g.setSettings({ skin: 'light', party: [] });
    g.switchCharacter(BARD.id);
    TestBed.tick();
    const r = await g.importText(bundle);
    expect(r.ok).toBe(true);
    expect(g.activeId()).toBe(ARTIFICER.id);
    expect(g.state().hp).toBe(39);
    expect(g.settings()).toMatchObject({ skin: 'dark', party: ['Ranger'] });
  });

  it('does not replace current saves with an empty or unreadable backup', async () => {
    const g = setup();
    g.damage(12);
    TestBed.tick();
    const valid = { 'fg.state.artificer': JSON.stringify(g.state()) };
    for (const data of [{}, { 'fg.state.artificer': 'broken' }, { ...valid, 'fg.state.bard': null },
      { ...valid, 'fg.journal.artificer': '{}' }, { ...valid, 'fg.dice.artificer': '{"20":null}' }]) {
      const result = await g.importText(JSON.stringify({ app: 'field-guide', kind: 'bundle', version: 1, data }));
      expect(result.ok).toBe(false);
      expect(g.state().hp).toBe(47);
    }
  });

  it('imports an old Artificer export', async () => {
    const g = setup();
    g.switchCharacter(BARD.id);
    const old = JSON.stringify({ app: 'field-guide', version: 1, state: { hp: 33, temp: 0, hd: 5, s1: 2, s2: 1, flash: 1 } });
    const r = await g.importText(old);
    expect(r.ok).toBe(true);
    expect(g.def().id).toBe(ARTIFICER.id);
    expect(localStorage.getItem('fg.active')).toBe(ARTIFICER.id);
    expect(g.state().hp).toBe(33);
  });

  it('keeps two Bard games independent across switching, reload and backup restore', async () => {
    const g = setup();
    g.switchCharacter(BARD.id);
    g.startSession('Old friends');
    g.setParty(['Ranger']);
    g.damage(9);
    g.act({ type: 'setNotes', text: 'Demo campaign only' });
    g.roll({ label: 'Test', spec: '1d20' });
    const dice = g.dice();

    g.newGame(BARD, '  Sunday  ');
    const sunday = g.activeId();
    expect(g.def()).toBe(BARD);
    expect(g.campaign()).toBe('Sunday');
    expect(g.state().hp).toBe(BARD.hpMax);
    expect(g.state().notes).not.toContain('Demo campaign');
    expect(g.party()).toEqual([]);
    expect(g.dice()).toEqual({});
    expect(g.canUndo()).toBe(false);
    expect(g.session()?.n).toBe(1);
    expect(g.journalOf(BARD.id).sessions[0].pausedAtMs).toBeDefined();
    g.damage(2);
    g.setParty(['Paladin']);
    TestBed.tick();
    const restored = setup(TestBed.inject(KvStore).all());
    expect(restored.activeId()).toBe(sunday);
    const bundle = restored.exportBundle();
    restored.switchCharacter(BARD.id);
    expect(restored.session()?.title).toBe('Old friends');
    expect(restored.session()?.pausedAtMs).toBeUndefined();
    expect(restored.state().hp).toBe(BARD.hpMax - 9);
    expect(restored.state().notes).toBe('Demo campaign only');
    expect(restored.party()).toEqual(['Ranger']);
    expect(restored.dice()).toEqual(dice);
    expect((await restored.importText(bundle)).ok).toBe(true);
    expect(restored.activeId()).toBe(sunday);
    expect(restored.state().hp).toBe(BARD.hpMax - 2);
    expect(restored.party()).toEqual(['Paladin']);
    expect(restored.saves()).toHaveLength(3);
    restored.newGame(BARD, 'sunday');
    expect(restored.saves()).toHaveLength(3);
  });

  it('saves Bard’s stats per session and restores them after reload and backup import', async () => {
    const g = setup();
    g.switchCharacter(BARD.id);
    g.startSession('First');
    g.damage(8);
    const resource = BARD.resources[0];
    g.act({ type: 'editSlots', level: 1, value: 0 });
    g.act({ type: 'editResource', resource: resource.id, value: 0 });
    expect(g.state().slots[0]).toBe(0);
    expect(g.state().resources[resource.id]).toBe(0);
    g.act({ type: 'setNotes', text: 'First only' });
    g.act({ type: 'startCombat' });
    g.roll({ label: 'First', spec: '1d20' });
    const first = g.state();
    const firstDice = g.dice();
    g.startSession('Second');
    expect(g.session()?.n).toBe(2);
    expect(g.state()).toMatchObject({ hp: BARD.hpMax, combat: null, notes: '', temp: 0, slots: BARD.spellcasting.slots });
    expect(g.state().resources[resource.id]).toBe(resource.max);
    expect(g.dice()).toEqual({});
    expect(g.canUndo()).toBe(false);
    expect(g.tray()).toEqual([]);
    g.damage(3);
    g.selectSession(1);
    expect(g.state()).toEqual(first);
    expect(g.dice()).toEqual(firstDice);
    expect(g.session()?.title).toBe('First');
    g.damage(1);
    expect(g.journal().entries.at(-1)?.session).toBe(1);
    const backup = g.exportBundle();
    const loaded = setup(TestBed.inject(KvStore).all());
    expect(loaded.session()?.n).toBe(1);
    expect(loaded.state().hp).toBe(BARD.hpMax - 9);
    loaded.selectSession(2);
    expect(loaded.state().hp).toBe(BARD.hpMax - 3);
    loaded.endSession();
    expect(loaded.session()).toBeNull();
    loaded.selectSession(2);
    expect(loaded.state().hp).toBe(BARD.hpMax - 3);
    loaded.startSession('Third');
    expect(loaded.session()?.n).toBe(3);
    expect((await loaded.importText(backup)).ok).toBe(true);
    loaded.selectSession(2);
    expect(loaded.state().hp).toBe(BARD.hpMax - 3);
  });

  it('preserves the active legacy board and leaves older entries as recaps', () => {
    const g = setup();
    g.startSession('Recap');
    g.startSession('Current');
    g.damage(5);
    TestBed.tick();
    const seed = TestBed.inject(KvStore).all();
    for (const key of Object.keys(seed)) if (key.startsWith('fg.session.')) delete seed[key];
    const loaded = setup(seed);
    loaded.startSession('New');
    expect(loaded.canResume(1)).toBe(false);
    loaded.selectSession(1);
    expect(loaded.session()?.n).toBe(3);
    loaded.selectSession(2);
    expect(loaded.state().hp).toBe(ARTIFICER.hpMax - 5);
  });

  it('keeps the selected session after a long real-time gap', () => {
    const g = setup();
    g.damage(1);
    expect(g.session()?.n).toBe(1);
    const j = g.journal();
    const old = new Date(Date.now() - 7 * HOUR * 1000).toISOString();
    g.journal.set({ ...j, entries: j.entries.map(e => ({ ...e, real: old })) });
    g.damage(1);
    expect(g.session()?.n).toBe(1);
  });

  it('migrates the old browser app’s saves on first run', () => {
    const kvSeed = { 'field-guide-v1': JSON.stringify({ hp: 40, temp: 0, hd: 7, s1: 4, s2: 3, flash: 4 }) };
    const g = setup(kvSeed);
    expect(TestBed.inject(KvStore).get('fg.migrated')).toBeTruthy();
    expect(g.stateOf(ARTIFICER.id).hp).toBe(40);
  });
});
