import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Game } from '../game/game';
import { contextOf, find } from '../game/commands';
import { Wiki } from '../game/wiki';
import { KvStore } from '../platform/kv-store';
import { SessionDialog } from './session';

describe('session and wiki shortcuts', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({});
    vi.stubGlobal('localStorage', { length: 0, setItem: vi.fn(), removeItem: vi.fn() });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('leaves the current board alone on cancel and resumes a named session with its own stats', () => {
    const game = TestBed.inject(Game);
    game.startSession('Flooded ruins');
    game.damage(7);
    const hp = game.state().hp;
    const start = find(contextOf(game), 'new session').find(c => c.id === 'session:new')!;
    start.run(game);
    const dialog = TestBed.createComponent(SessionDialog);
    dialog.detectChanges();
    const el = dialog.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Flooded ruins');
    expect(el.textContent).toContain(hp + '/' + game.hpMax());
    el.querySelector<HTMLButtonElement>('.foot .ghost')!.click();
    expect(game.overlay()).toBeNull();
    expect(game.session()?.n).toBe(1);
    expect(game.state().hp).toBe(hp);
    start.run(game);
    const input = el.querySelector<HTMLInputElement>('input')!;
    input.value = ' A new journey ';
    input.dispatchEvent(new Event('input'));
    el.querySelector('form')!.requestSubmit();
    expect(game.session()?.title).toBe('A new journey');
    expect(game.state().hp).toBe(game.hpMax());
    const resume = find(contextOf(game), 'flooded ruins')[0];
    expect(resume.detail).toContain(hp + ' HP');
    resume.run(game);
    expect(game.session()?.title).toBe('Flooded ruins');
    expect(game.state().hp).toBe(hp);
    expect(game.savedSessions().map(s => s.n)).toEqual([2]);
  });

  it('saves references only and allows two editions of a page to be pinned independently', () => {
    const wiki = TestBed.inject(Wiki);
    const page = { name: 'Beacon', context: '', kind: 'Spells', source: 'A', edition: 2014, id: 99, blocks: ['text'] };
    const revised = { ...page, source: 'B', edition: 2024 };
    wiki.togglePin(page);
    wiki.togglePin(revised);
    expect(wiki.pins().length).toBe(2);
    expect(TestBed.inject(KvStore).get('fg.wiki.pins')).not.toMatch(/blocks|"id"/);
    wiki.togglePin(page);
    expect(wiki.isPinned(page)).toBe(false);
    expect(wiki.isPinned(revised)).toBe(true);
    wiki.showPins();
    expect(wiki.pinnedOnly()).toBe(true);
    wiki.open('other');
    expect(wiki.pinnedOnly()).toBe(false);
  });
});
