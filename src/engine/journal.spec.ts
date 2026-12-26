import { CLOCK_START } from './core';
import { MAX_ENTRIES, append, currentSession, emptyJournal, endSession, recap, recapLine, restoreJournal, setSessionPaused, startSession } from './journal';

const t0 = new Date('2026-11-15T19:00:00Z');
const later = (min: number) => new Date(t0.getTime() + min * 60000);

describe('journal', () => {
  it('keeps player notes separate from HP events and automatic entries after a restart', () => {
    const j = restoreJournal(append(startSession(emptyJournal(), CLOCK_START, t0), [
      { kind: 'memo', text: 'Took 5 damage from the trap last time.', at: CLOCK_START },
      { kind: 'memo', text: 'Healed 7 villagers.', at: CLOCK_START },
      { kind: 'note', text: 'Gained Inspiration.', at: CLOCK_START },
    ], later(5)));
    expect(j.entries.filter(e => e.kind === 'memo')).toHaveLength(2);
    expect(recap(j, 1)).toMatchObject({ healed: 0, damageTaken: 0 });
  });

  it('excludes time spent in another game across saves and repeated switches', () => {
    let j = startSession(emptyJournal(), CLOCK_START, t0);
    j = setSessionPaused(j, true, later(5).getTime());
    expect(recap(j, 1).realDuration).toBe(300);
    j = setSessionPaused(restoreJournal(j), false, later(500).getTime());
    j = setSessionPaused(j, true, later(510).getTime());
    j = setSessionPaused(restoreJournal(j), false, later(600).getTime());
    j = endSession(j, CLOCK_START, later(605));
    expect(recap(restoreJournal(j), 1).realDuration).toBe(20 * 60);
  });

  it('opens and closes numbered sessions', () => {
    let j = startSession(emptyJournal(), CLOCK_START, t0, 'Undermountain');
    expect(currentSession(j)).toMatchObject({ n: 1, title: 'Undermountain' });
    j = append(j, [{ kind: 'hp', text: 'Took 5 damage: 59 → 54 HP.', at: CLOCK_START }], later(5));
    expect(j.entries.at(-1)).toMatchObject({ session: 1, id: 2 });
    j = endSession(j, CLOCK_START + 600, later(120));
    expect(currentSession(j)).toBeNull();
    expect(j.sessions[0].endedAt).toBe(CLOCK_START + 600);
    j = startSession(j, CLOCK_START + 700, later(2000));
    expect(currentSession(j)!.n).toBe(2);
  });
  it('starting a new session closes the open one', () => {
    let j = startSession(emptyJournal(), 0, t0);
    j = startSession(j, 10, later(1));
    expect(j.sessions[0].endedReal).not.toBeNull();
    expect(j.sessions.length).toBe(2);
  });
  it('caps the number of entries', () => {
    let j = emptyJournal();
    j = append(j, Array.from({ length: MAX_ENTRIES + 10 }, (_, i) => ({ kind: 'note' as const, text: `n${i}`, at: 0 })), t0);
    expect(j.entries.length).toBe(MAX_ENTRIES);
    expect(j.entries[0].text).toBe('n10');
  });
  it('builds a recap from the session’s events', () => {
    let j = startSession(emptyJournal(), CLOCK_START, t0);
    j = append(j, [
      { kind: 'combat', text: 'Combat started.', at: CLOCK_START },
      { kind: 'cast', text: 'Cast Web (2nd-level slot) — concentrating until Day 1 · 09:00.', at: CLOCK_START },
      { kind: 'cast', text: 'Cast Fire Bolt.', at: CLOCK_START + 6 },
      { kind: 'cast', text: 'Cast Fire Bolt.', at: CLOCK_START + 12 },
      { kind: 'hp', text: 'Took 12 damage: 59 → 47 HP.', at: CLOCK_START + 12 },
      { kind: 'hp', text: 'Took 47 damage: 47 → 0 HP.', at: CLOCK_START + 18 },
      { kind: 'hp', text: 'Healed 7 (Healing Word): Artificer is conscious again at 7 HP. Still prone.', at: CLOCK_START + 18 },
      { kind: 'combat', text: 'Combat ended after 4 rounds (4 rounds).', at: CLOCK_START + 24 },
      { kind: 'roll', text: 'Fire Bolt to hit', at: CLOCK_START + 6, roll: { label: 'Fire Bolt to hit', total: 27, detail: 'd20[20] + 7', nat: 20 } },
      { kind: 'rest', text: 'Long rest: full HP…', at: CLOCK_START + 9 * 3600 },
    ], later(30));
    const r = recap(j, 1);
    expect(r).toMatchObject({ damageTaken: 59, healed: 7, combats: 1, rounds: 4, longRests: 1, downs: 1, nat20s: 1 });
    expect(r.spells).toEqual([{ name: 'Fire Bolt', count: 2 }, { name: 'Web', count: 1 }]);
    expect(r.gameDuration).toBe(9 * 3600);
    expect(recapLine(r)).toBe('1 fight (4 rounds) · 3 spells · 59 damage taken · 1 long rest · 9 h in game');
  });
  it('restores safely', () => {
    expect(restoreJournal(null)).toEqual(emptyJournal());
    const j = restoreJournal({ v: 1, sessions: [{ n: 1, startedReal: t0.toISOString() }], entries: [{ id: 4, kind: 'hp', text: 'x', at: 3 }, { id: 'bad' }], nextId: 2 });
    expect(j.entries).toHaveLength(1);
    expect(j.nextId).toBe(5);
    expect(j.sessions[0]).toMatchObject({ n: 1, endedReal: null });
  });
});
