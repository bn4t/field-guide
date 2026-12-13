import { TestBed } from '@angular/core/testing';
import { BARD } from '../../engine/characters';
import { PlayScreen } from './play';
import { Game } from '../game/game';
import { JournalScreen } from './journal';
import { SatchelScreen } from './satchel';
import { ChecksScreen } from './checks';
import { SpellsScreen } from './spells';

function type(input: HTMLInputElement, value: string): void {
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
