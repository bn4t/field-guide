import { TestBed } from '@angular/core/testing';
import { BARD } from '../../engine/characters';
import { PlayScreen } from './play';
import { AttackSheet } from '../overlays/attack';
import { NotesDialog } from '../overlays/notes';
import { PhysicalEntry } from '../shell/physical-entry';
import { Hud } from '../hud/hud';
import { Inspector } from '../shell/inspector';
import { Game } from '../game/game';
import { JournalScreen } from './journal';
import { SatchelScreen } from './satchel';
import { ChecksScreen } from './checks';
import { SpellsScreen } from './spells';

function type(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  TestBed.tick();
}

describe('Screen interactions', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({});
    // Each fixture gets an empty save store, independent of the previous screen.
    vi.stubGlobal('localStorage', { length: 0, setItem: vi.fn(), removeItem: vi.fn() });
    // jsdom has no layout or scrolling.
    vi.stubGlobal('requestAnimationFrame', () => 0);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('finds saves by full ability name and skills by name', () => {
    const fixture = TestBed.createComponent(ChecksScreen);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const input = el.querySelector<HTMLInputElement>('input[type=search]')!;
    type(input, 'dexterity save');
    expect(el.querySelector('.ck-matches')?.textContent).toContain('DEX save');
    type(input, 'stealth');
    expect(el.querySelector('.ck-matches')?.textContent).toContain('Stealth');
    expect(el.querySelectorAll('.ck-matches button')).toHaveLength(1);
  });

  it('keeps an Investigation roll and its bonuses across lookups and Flash undo, within one session', () => {
    const game = TestBed.inject(Game);
    game.setSettings({ physical: true });
    const board = TestBed.createComponent(PlayScreen);
    board.detectChanges();
    const el = board.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('.skill-strip button[aria-label*="Investigation"]')!.click();
    expect(game.pendingPhysical()?.spec).toBe('1d20+7');
    game.submitPhysical('11');
    board.detectChanges();
    el.querySelector<HTMLButtonElement>('.skill-total .btn')!.click();
    game.submitPhysical('3');
    board.detectChanges();
    el.querySelectorAll<HTMLButtonElement>('.skill-total .btn')[1].click();
    board.detectChanges();
    expect(el.querySelector('.skill-total strong')?.textContent).toBe('25');
    board.destroy();
    const checks = TestBed.createComponent(ChecksScreen);
    const total = () => {
      checks.detectChanges();
      return checks.nativeElement.querySelector('.lr-n')?.textContent;
    };
    expect(total()).toBe('25');
    game.undo();
    expect(total()).toBe('21');
    game.redo();
    expect(total()).toBe('25');
    game.startSession('Next');
    expect(total()).toBeUndefined();
  });

  it('adjusts passives for ongoing disadvantage, independently of tray mode and sensory warnings', () => {
    const game = TestBed.inject(Game);
    const board = TestBed.createComponent(PlayScreen);
    const passive = () => {
      board.detectChanges();
      return board.nativeElement.querySelector('.skill-strip button[aria-label*="Investigation"]');
    };
    game.rollMode.set('advantage');
    expect(passive().textContent).toContain('Passive 17');
    game.rollMode.set('normal');
    game.setSettings({ physical: true });
    game.act({ type: 'toggleCondition', condition: 'poisoned' });
    game.act({ type: 'toggleCondition', condition: 'deafened' });
    expect(passive().textContent).toContain('Passive 12');
    passive().click();
    expect(game.pendingPhysical()?.mode).toBe('disadvantage');
  });

  it('swaps duplicate quick skills without changing another game', () => {
    const game = TestBed.inject(Game);
    const board = TestBed.createComponent(PlayScreen);
    board.detectChanges();
    const el = board.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('fg-quick-checks .sl button')!.click();
    board.detectChanges();
    const fields = el.querySelectorAll<HTMLSelectElement>('.skill-strip select');
    fields[0].value = 'Stealth';
    fields[0].dispatchEvent(new Event('change'));
    board.detectChanges();
    expect(Array.from(fields, f => f.value)).toEqual(['Stealth', 'Investigation', 'Insight', 'Perception', 'Arcana']);
    game.switchCharacter(BARD.id);
    board.detectChanges();
    expect(el.querySelector('.skill-strip')?.textContent).toContain('Persuasion');
    expect(game.profiles()[BARD.id]?.quickSkills).toBeUndefined();
  });

  it('logs only the selected clue or current line and keeps the scratchpad through Undo', () => {
    const game = TestBed.inject(Game);
    game.damage(7);
    game.open({ kind: 'notes' });
    const dialog = TestBed.createComponent(NotesDialog);
    dialog.detectChanges();
    const el = dialog.nativeElement as HTMLElement;
    const pad = el.querySelector('textarea')!;
    const text = 'Find Nera. Private theory.\nEast door is trapped.';
    type(pad, text);
    const notes = () => game.journal().entries.filter(e => e.kind === 'memo').map(e => e.text);
    expect(notes()).toEqual([]);
    pad.setSelectionRange(0, 10);
    el.querySelectorAll<HTMLButtonElement>('.pad-actions button')[1].click();
    pad.setSelectionRange(text.length, text.length);
    pad.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }));
    game.undo();
    expect(game.state()).toMatchObject({ hp: 59, notes: text });
    expect(notes()).toEqual(['Find Nera.', 'East door is trapped.']);
  });

  it('jumps directly to the player’s clues without unrelated events or recap statistics', () => {
    const game = TestBed.inject(Game);
    game.act({ type: 'setInspiration', value: true });
    game.logNote('Meet Nera at midnight');
    game.open({ kind: 'notes' });
    const notes = TestBed.createComponent(NotesDialog);
    notes.detectChanges();
    notes.nativeElement.querySelector('.pad-recent button').click();
    expect(game.screen()).toBe('journal');
    notes.destroy();
    const journal = TestBed.createComponent(JournalScreen);
    journal.detectChanges();
    const el = journal.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.je')).toHaveLength(1);
    expect(el.querySelector('.je')?.textContent).toContain('Meet Nera');
    expect(el.querySelector('.recap')).toBeNull();
    expect(el.querySelector('.jr-head')?.textContent).toContain('Copy notes');
  });

  it('advances a safe minute immediately and previews a skip that would end an effect', () => {
    const game = TestBed.inject(Game);
    const now = game.now();
    game.act({ type: 'addEffect', name: 'Light', seconds: 600 });
    const board = TestBed.createComponent(PlayScreen);
    board.detectChanges();
    const steps = (board.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.time-action .table-links button');
    steps[0].click();
    board.detectChanges();
    expect(game.now()).toBe(now + 60);
    expect(steps[1].classList.contains('time-warn')).toBe(true);
    expect(steps[1].title).toContain('In 9 min · Light ends.');
    steps[1].click();
    expect(game.overlay()).toEqual({ kind: 'time', seconds: 600 });
    expect(game.now()).toBe(now + 60);
    expect(game.state().effects).toHaveLength(1);
  });

  it('previews capped healing and lets the player recover an accidentally spent Hit Die', () => {
    const game = TestBed.inject(Game);
    game.damage(2);
    game.act({ type: 'shortRest' });
    const board = TestBed.createComponent(PlayScreen);
    board.detectChanges();
    const el = board.nativeElement as HTMLElement;
    const face = el.querySelector<HTMLInputElement>('.hd-in')!;
    type(face, '9');
    expect(el.querySelector('.hd-invalid')).toBeTruthy();
    type(face, '8');
    expect(el.querySelector('.hd-preview')?.textContent).toContain('57 → 59 HP · Heal 2');
    face.form!.dispatchEvent(new Event('submit', { cancelable: true }));
    board.detectChanges();
    expect(game.state()).toMatchObject({ hp: 59, hitDice: 6, rest: { healed: 2 } });
    expect(el.querySelector('.hd-in')).toBeNull();
    el.querySelector<HTMLButtonElement>('.hd-summary button')!.click();
    expect(game.state()).toMatchObject({ hp: 57, hitDice: 7, rest: { spent: 0 } });
  });

  it('lets Bard browse turn options without spending a turn', () => {
    const fixture = TestBed.createComponent(PlayScreen);
    const game = TestBed.inject(Game);
    game.switchCharacter(BARD.id);
    game.act({ type: 'startCombat' });
    game.act({ type: 'startTurn' });
    const before = game.state();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('.turn-groups button'));
    for (const [group, example] of [['Attacks', 'Rapier'], ['Spells', 'Vicious Mockery'], ['Abilities & items', 'Bardic Inspiration'], ['Basic actions', 'Disengage']]) {
      buttons.find(b => b.textContent === group)!.click();
      fixture.detectChanges();
      expect(el.querySelector('.turn-groups [aria-pressed=true]')?.textContent).toBe(group);
      expect(el.querySelector(group === 'Basic actions' ? '[fg-play-actions]' : '.opts')?.textContent).toContain(example);
    }
    expect(game.state()).toBe(before);
  });

  it('keeps opportunity damage through a lookup, undo and redo without a second reaction', () => {
    const game = TestBed.inject(Game);
    game.switchCharacter(BARD.id);
    game.act({ type: 'startCombat' });
    game.act({ type: 'startTurn' });
    game.act({ type: 'endTurn' });
    const board = TestBed.createComponent(PlayScreen);
    board.detectChanges();
    const buttons = Array.from((board.nativeElement as HTMLElement).querySelectorAll('button'));
    buttons.find(b => b.textContent.includes('Opportunity attack'))!.click();
    expect(game.combat()?.reaction).toBe(true);
    board.destroy();
    game.go('checks');
    game.go('play');
    const back = TestBed.createComponent(PlayScreen);
    back.detectChanges();
    const el = back.nativeElement as HTMLElement;
    expect(el.querySelector('.resolving')?.textContent).toContain('Damage');
    game.undo();
    back.detectChanges();
    expect(el.querySelector('.resolving')).toBeNull();
    game.redo();
    back.detectChanges();
    expect(el.querySelector('.resolving')?.textContent).toContain('Crit');
    el.querySelector<HTMLButtonElement>('.opt-done')!.click();
    expect(game.resolving()).toBeNull();
    expect(game.combat()?.reaction).toBe(true);
  });

  it('keeps a HUD command while other rolls arrive and clears it at a session switch', () => {
    const g = TestBed.inject(Game);
    g.startSession();
    const hud = TestBed.createComponent(Hud);
    hud.detectChanges();
    const input = hud.nativeElement.querySelector('.hud-q input') as HTMLInputElement;
    type(input, '-24');
    window.dispatchEvent(new StorageEvent('storage', { key: 'fg.journal.artificer', newValue: JSON.stringify(g.journal()) }));
    hud.detectChanges();
    expect(input.value).toBe('-24');
    g.startSession();
    hud.detectChanges();
    expect(input.value).toBe('');
  });

  it('separates undoing an attack from skipping just the physical roll', () => {
    const game = TestBed.inject(Game);
    game.act({ type: 'startCombat' });
    game.act({ type: 'startTurn' });
    game.setSettings({ physical: true });
    const board = TestBed.createComponent(PlayScreen);
    const tray = TestBed.createComponent(PhysicalEntry);
    const cast = () => {
      board.detectChanges();
      board.nativeElement.querySelector('.opt .btn.pri').click();
      tray.detectChanges();
    };
    const el = tray.nativeElement as HTMLElement;
    const button = (name: string) => Array.from(el.querySelectorAll('button')).find(b => b.textContent.includes(name))!;
    cast();
    const input = el.querySelector('input')!;
    type(input, '21');
    expect(el.textContent).toContain('Die 1 must be 1–20');
    type(input, '20');
    expect(el.textContent).toContain('Total 27 · NAT 20');
    expect(game.lastRoll()).toBeNull();
    button('Undo cast').click();
    expect(game.combat()?.action).toBe(false);
    expect(game.resolving()).toBeNull();
    cast();
    button('Skip roll').click();
    expect(game.combat()?.action).toBe(true);
    expect(game.resolving()?.key).toMatch(/^spell:/);
    expect(game.pendingPhysical()).toBeNull();
    expect(game.lastRoll()).toBeNull();
  });

  it('applies attack effects and keeps Fire Bolt damage visible without suggesting another attack', () => {
    const game = TestBed.inject(Game);
    game.act({ type: 'startCombat' });
    game.act({ type: 'startTurn' });
    game.act({ type: 'addEffect', name: 'Bless', seconds: 60, mods: { dice: [{ on: ['attack'], add: '1d4' }] } });
    game.setSettings({ physical: true });
    const board = TestBed.createComponent(PlayScreen);
    board.detectChanges();
    const el = board.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('.opt .btn.pri')!.click();
    expect(game.pendingPhysical()?.spec).toBe('d20+7+1d4');
    expect(game.submitPhysical('20 1')).toBe(true);
    expect(game.lastRoll()?.total).toBe(28);
    board.detectChanges();
    expect(el.querySelector('.resolving')?.textContent).toContain('Fire Bolt');
    expect(el.querySelector('.opts')?.textContent).not.toContain('Draw');
    const next = el.querySelector<HTMLButtonElement>('.resolving .btn.pri')!;
    expect(next.textContent).toContain('Crit');
    next.click();
    expect(game.physicalUndo()).toBeFalsy();
    expect(game.submitPhysical('1 2 3 4 5 6')).toBe(true);
    game.roll({ label: 'Other die', spec: 'd20' });
    game.submitPhysical('2');
    board.detectChanges();
    expect(Array.from(el.querySelectorAll('.strike-roll strong'), n => n.textContent)).toEqual(['28', '21']);
    expect(el.querySelector('.opt-done.finish')).toBeTruthy();
    el.querySelector<HTMLButtonElement>('.resolving .row-btns .btn')!.click();
    expect(game.submitPhysical('1 4')).toBe(true);
    board.detectChanges();
    expect(el.querySelector('.strike-next')?.textContent).toContain('Automatic miss');
    expect(el.querySelector('.strike-roll.damage')).toBeNull();
    game.act({ type: 'endTurn' });
    expect(game.resolving()).toBeNull();
    game.undo();
    expect(game.resolving()?.key).toMatch(/^spell:/);
  });

  it('updates class tools and the next-turn plan after an explicit equipment swap', () => {
    const game = TestBed.inject(Game);
    const fixture = TestBed.createComponent(PlayScreen);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('input[aria-label="Tiny object and its property"]')).toBeNull();
    el.querySelector<HTMLButtonElement>('.opt .btn.pri')!.click();
    fixture.detectChanges();
    expect(game.state().hands.right).toBe('smiths');
    expect(el.querySelector('input[aria-label="Tiny object and its property"]')).not.toBeNull();
    game.act({ type: 'startCombat' });
    fixture.detectChanges();
    expect(el.querySelector('.plan')?.textContent).toContain('workshop');
    expect(el.querySelector('.plan')?.textContent).not.toContain('Activate');
    expect(el.querySelector('.plan')?.textContent).not.toContain('through the wand');
  });

  it('opens the Shield choice on Enter without spending a slot, supports correcting damage', () => {
    const game = TestBed.inject(Game);
    game.act({ type: 'startCombat' });
    game.open({ kind: 'attack' });
    const fixture = TestBed.createComponent(AttackSheet);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const total = el.querySelector<HTMLInputElement>('#fg-atk-total')!;
    type(total, '21');
    total.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(document.activeElement?.id).toBe('fg-atk-shield');
    expect(game.state().slots[0]).toBe(4);
    expect(game.combat()?.reaction).toBe(false);
    total.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true }));
    fixture.detectChanges();
    type(el.querySelector<HTMLInputElement>('#fg-atk-dmg')!, '9.5');
    expect(el.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled).toBe(true);
    el.querySelector<HTMLButtonElement>('.atk-back')!.click();
    fixture.detectChanges();
    expect(el.querySelector<HTMLInputElement>('#fg-atk-total')?.value).toBe('21');
    expect(game.state().hp).toBe(59);
  });

  it('previews actual HP and concentration DC, rejecting fractional or oversized entries', () => {
    const game = TestBed.inject(Game);
    game.act({ type: 'cast', spell: 'Web', slot: 2 });
    const fixture = TestBed.createComponent(Inspector);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const input = el.querySelector<HTMLInputElement>('#fg-hp-amt')!;
    for (const value of ['3.5', '1000', '-2']) {
      type(input, value);
      expect(el.querySelector<HTMLButtonElement>('.dmg')!.disabled).toBe(true);
    }
    type(input, '30');
    expect(el.querySelector('.hp-hint')!.textContent).toContain('29 HP · DC 15');
    expect(game.state().hp).toBe(59);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(game.state().hp).toBe(29);
    expect(input.value).toBe('');
    type(input, '6');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
    expect(game.state().hp).toBe(35);
  });

  it('keeps the cast button aligned with spell search and removes it for no matches', () => {
    const fixture = TestBed.createComponent(SpellsScreen);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const input = el.querySelector<HTMLInputElement>('.search input')!;
    type(input, 'Web');
    expect(el.querySelector('.sdet h2')?.textContent).toBe('Web');
    expect(el.querySelector('.castbar')?.textContent).toContain('Cast Web');
    type(input, 'no such spell');
    expect(el.querySelector('.castbar')).toBeNull();
    el.querySelector<HTMLButtonElement>('.spell-empty button')!.click();
    fixture.detectChanges();
    expect(input.value).toBe('');
    expect(el.querySelector('.sit[aria-current=true] .sn')?.textContent).toBe(el.querySelector('.sdet h2')?.textContent);
  });

  it('finds inventory items by notes and clears the search after adding an item', () => {
    const fixture = TestBed.createComponent(SatchelScreen);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const input = el.querySelector<HTMLInputElement>('input[type=search]')!;
    type(input, 'spellcasting focus');
    expect(el.querySelector('[aria-label=Inventory] .rows')?.textContent).toContain('wand');
    type(input, 'not here');
    expect(el.querySelector('[aria-label=Inventory] .rows')?.textContent).toContain('No matching items');
    el.querySelector<HTMLInputElement>('#fg-add-name')!.value = 'Silver key';
    el.querySelector<HTMLFormElement>('.sat-add')!.requestSubmit();
    fixture.detectChanges();
    expect(input.value).toBe('');
    expect(el.querySelector('[aria-label=Inventory] .rows')?.textContent).toContain('Silver key');
  });

  it('shows a clean journal initially and clears stale filters when switching sessions', () => {
    const fixture = TestBed.createComponent(JournalScreen);
    const game = TestBed.inject(Game);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.recap')).toBeNull();
    game.startSession('First');
    game.damage(1);
    game.startSession('Second');
    fixture.detectChanges();
    const input = el.querySelector<HTMLInputElement>('input[type=search]')!;
    type(input, 'missing');
    el.querySelectorAll<HTMLButtonElement>('.jr-side button')[1].click();
    fixture.detectChanges();
    expect(input.value).toBe('');
    expect(el.querySelector('.jr-head')?.textContent).toContain('First');
    expect(el.querySelector('.je')).not.toBeNull();
  });
});
