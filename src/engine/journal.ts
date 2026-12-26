/**
 * Session journal: every engine event and roll, stamped with both game
 * time and real time, grouped into play sessions. Plus a recap builder.
 */
import { formatDuration } from './core';
import type { RollMode } from './dice';
import { EventKind } from './engine';

export interface JournalEntry {
  id: number;
  /** Game time (seconds). */
  at: number;
  /** Real time, ISO string. */
  real: string;
  kind: EventKind | 'memo' | 'roll' | 'session' | 'legacy' | 'refused';
  text: string;
  tone?: 'good' | 'bad' | 'info';
  session: number;
  /** Roll detail for kind 'roll'. */
  roll?: {
    label: string; total: number; detail: string; nat?: number | null;
    /** Older journals and engine events can omit tray metadata. */
    spec?: string; mode?: RollMode; physical?: boolean; crit?: boolean;
  };
  /** On the entry that ends a fight: how many rounds it ran. */
  fight?: { rounds: number };
  /** The combat round it happened in, when one was running (game time stands still within a round). */
  round?: number;
}

export interface Session {
  n: number;
  title: string;
  startedReal: string;
  endedReal: string | null;
  pausedAtMs?: number;
  resumedAtMs?: number;
  pausedMs?: number;
  startedAt: number;
  endedAt: number | null;
}

export interface Journal {
  v: 1;
  sessions: Session[];
  entries: JournalEntry[];
  nextId: number;
}

export const MAX_ENTRIES = 5000;

export const emptyJournal = (): Journal => ({ v: 1, sessions: [], entries: [], nextId: 1 });

export function currentSession(j: Journal): Session | null {
  // Resuming an older session keeps the list in creation order.
  for (let i = j.sessions.length - 1; i >= 0; i--) {
    if (j.sessions[i].endedReal === null) return j.sessions[i];
  }
  return null;
}

/** Switching saves suspends the table clock without closing the journal session. */
export function setSessionPaused(j: Journal, paused: boolean, now = Date.now()): Journal {
  const s = currentSession(j);
  if (!s || (s.pausedAtMs !== undefined) === paused) return j;
  const updated = paused ? { ...s, pausedAtMs: now } : {
    ...s, pausedAtMs: undefined, resumedAtMs: now,
    pausedMs: (s.pausedMs ?? 0) + Math.max(0, now - s.pausedAtMs!),
  };
  return { ...j, sessions: j.sessions.map(item => item === s ? updated : item) };
}

export function sessionSeconds(s: Session, now = Date.now()): number {
  const end = s.endedReal ? Date.parse(s.endedReal) : s.pausedAtMs ?? now;
  return Math.max(0, end - Date.parse(s.startedReal) - (s.pausedMs ?? 0)) / 1000;
}

export function startSession(j: Journal, gameNow: number, realNow: Date, title = ''): Journal {
  const open = currentSession(j);
  const sessions = open ? j.sessions.map(s => s === open ? { ...s, endedReal: realNow.toISOString(), endedAt: gameNow } : s) : [...j.sessions];
  const n = (sessions[sessions.length - 1]?.n ?? 0) + 1;
  sessions.push({ n, title: title.trim().slice(0, 120), startedReal: realNow.toISOString(), endedReal: null, startedAt: gameNow, endedAt: null });
  return append({ ...j, sessions }, [{ kind: 'session', text: `Session ${n} started.`, at: gameNow }], realNow);
}

export function endSession(j: Journal, gameNow: number, realNow: Date): Journal {
  const open = currentSession(j);
  if (!open) return j;
  const ended = append(j, [{ kind: 'session', text: `Session ${open.n} ended.`, at: gameNow }], realNow);
  return { ...ended, sessions: ended.sessions.map(s => s.n === open.n ? { ...s, endedReal: realNow.toISOString(), endedAt: gameNow } : s) };
}

/** The caller saves and closes the outgoing session before restoring this one. */
export function resumeSession(j: Journal, n: number, gameNow: number, now: Date): Journal {
  const target = j.sessions.find(s => s.n === n);
  if (!target?.endedReal || currentSession(j)) return j;
  const resumed = {
    ...target, endedReal: null, endedAt: null, resumedAtMs: now.getTime(),
    pausedMs: (target.pausedMs ?? 0) + Math.max(0, now.getTime() - Date.parse(target.endedReal)),
  };
  const sessions = j.sessions.map(s => s === target ? resumed : s);
  return append({ ...j, sessions }, [{ kind: 'session', text: `Session ${n} resumed.`, at: gameNow }], now);
}

export function renameSession(j: Journal, n: number, title: string): Journal {
  return { ...j, sessions: j.sessions.map(s => s.n === n ? { ...s, title: title.trim().slice(0, 120) } : s) };
}

export interface NewEntry { kind: JournalEntry['kind']; text: string; at: number; tone?: JournalEntry['tone']; roll?: JournalEntry['roll']; fight?: JournalEntry['fight']; round?: number }

export function append(j: Journal, items: NewEntry[], realNow: Date): Journal {
  if (!items.length) return j;
  const session = currentSession(j)?.n ?? 0;
  let id = j.nextId;
  const real = realNow.toISOString();
  const added: JournalEntry[] = items.map(e => ({ id: id++, at: e.at, real, kind: e.kind, text: e.text, session, ...(e.tone ? { tone: e.tone } : {}), ...(e.roll ? { roll: e.roll } : {}), ...(e.fight ? { fight: e.fight } : {}), ...(e.round ? { round: e.round } : {}) }));
  const entries = [...j.entries, ...added];
  return { ...j, entries: entries.length > MAX_ENTRIES ? entries.slice(entries.length - MAX_ENTRIES) : entries, nextId: id };
}

export interface Recap {
  session: Session | null;
  entries: number;
  realDuration: number | null;
  gameDuration: number | null;
  damageTaken: number;
  healed: number;
  spells: { name: string; count: number }[];
  combats: number;
  rounds: number;
  shortRests: number;
  longRests: number;
  downs: number;
  nat20s: number;
  nat1s: number;
  highlights: string[];
}

/** Summarise one session (or the whole journal when `n` is null). */
export function recap(j: Journal, n: number | null): Recap {
  const session = n === null ? null : j.sessions.find(s => s.n === n) ?? null;
  const list = n === null ? j.entries : j.entries.filter(e => e.session === n);
  const spells = new Map<string, number>();
  let damageTaken = 0, healed = 0, combats = 0, rounds = 0, shortRests = 0, longRests = 0, downs = 0, nat20s = 0, nat1s = 0;
  const highlights: string[] = [];
  for (const e of list) {
    const dmg = /^Took (\d+) damage/.exec(e.text);
    if (e.kind === 'hp' && dmg) damageTaken += Number(dmg[1]);
    const heal = /^Healed (\d+)/.exec(e.text);
    if (e.kind === 'hp' && heal) healed += Number(heal[1]);
    const cast = /^Cast (.+?)(?: \(| as a ritual| —|\.$)/.exec(e.text);
    if (e.kind === 'cast' && cast) spells.set(cast[1], (spells.get(cast[1]) ?? 0) + 1);
    // A fight counts once it has run a round; a start undone straight away isn't one.
    const ran = e.fight?.rounds ?? (e.kind === 'combat' ? Number(/^Combat ended after (\d+) round/.exec(e.text)?.[1] ?? 0) : 0);
    if (ran >= 1) { combats++; rounds += ran; }
    if (e.kind === 'rest' && /^Short rest/.test(e.text)) shortRests++;
    if (e.kind === 'rest' && /^Long rest/.test(e.text)) longRests++;
    if (e.kind === 'hp' && /→ 0 HP/.test(e.text)) { downs++; highlights.push(e.text); }
    if (e.kind === 'death' && e.tone === 'bad' && /dies|death/i.test(e.text)) highlights.push(e.text);
    if (e.roll?.nat === 20) { nat20s++; highlights.push(`Natural 20: ${e.roll.label}`); }
    if (e.roll?.nat === 1) nat1s++;
    if (e.kind === 'cannon' && /destroyed/.test(e.text)) highlights.push(e.text);
  }
  const realDuration = session ? sessionSeconds(session) : null;
  const gameDuration = session && list.length ? Math.max(...list.map(e => e.at)) - session.startedAt : null;
  return {
    session, entries: list.length, realDuration, gameDuration, damageTaken, healed,
    spells: [...spells].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    combats, rounds, shortRests, longRests, downs, nat20s, nat1s, highlights: highlights.slice(0, 8),
  };
}

export function recapLine(r: Recap): string {
  const bits: string[] = [];
  if (r.combats) bits.push(`${r.combats} fight${r.combats === 1 ? '' : 's'} (${r.rounds} round${r.rounds === 1 ? '' : 's'})`);
  const casts = r.spells.reduce((n, s) => n + s.count, 0);
  if (casts) bits.push(`${casts} spell${casts === 1 ? '' : 's'}`);
  if (r.damageTaken) bits.push(`${r.damageTaken} damage taken`);
  if (r.longRests) bits.push(`${r.longRests} long rest${r.longRests === 1 ? '' : 's'}`);
  if (r.gameDuration) bits.push(`${formatDuration(r.gameDuration)} in game`);
  return bits.join(' · ') || (r.entries ? `${r.entries} ${r.entries === 1 ? 'entry' : 'entries'}` : 'Nothing logged yet');
}

/** Validate a stored journal. */
export function restoreJournal(raw: unknown): Journal {
  const base = emptyJournal();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  if (r['v'] !== 1) return base;
  const sessions = Array.isArray(r['sessions']) ? r['sessions'].flatMap(x => {
    if (!x || typeof x !== 'object') return [];
    const s = x as Record<string, unknown>;
    if (typeof s['n'] !== 'number' || typeof s['startedReal'] !== 'string') return [];
    return [{
      n: Math.floor(s['n']), title: typeof s['title'] === 'string' ? s['title'].slice(0, 120) : '',
      ...Object.fromEntries(['pausedAtMs', 'resumedAtMs', 'pausedMs'].filter(k => Number.isFinite(s[k]) && Number(s[k]) >= 0).map(k => [k, s[k]])),
      startedReal: s['startedReal'], endedReal: typeof s['endedReal'] === 'string' ? s['endedReal'] : null,
      startedAt: typeof s['startedAt'] === 'number' ? s['startedAt'] : 0, endedAt: typeof s['endedAt'] === 'number' ? s['endedAt'] : null,
    }];
  }) : [];
  const kinds = new Set(['hp', 'death', 'conc', 'cast', 'resource', 'combat', 'turn', 'time', 'rest', 'effect', 'condition', 'item', 'cannon', 'note', 'memo', 'edit', 'roll', 'session', 'legacy', 'refused']);
  const entries = Array.isArray(r['entries']) ? r['entries'].flatMap(x => {
    if (!x || typeof x !== 'object') return [];
    const e = x as Record<string, unknown>;
    if (typeof e['id'] !== 'number' || typeof e['text'] !== 'string' || !kinds.has(e['kind'] as string)) return [];
    const out: JournalEntry = {
      id: e['id'], at: typeof e['at'] === 'number' ? e['at'] : 0, real: typeof e['real'] === 'string' ? e['real'] : new Date(0).toISOString(),
      kind: e['kind'] as JournalEntry['kind'], text: e['text'].slice(0, 500), session: typeof e['session'] === 'number' ? e['session'] : 0,
    };
    if (e['tone'] === 'good' || e['tone'] === 'bad' || e['tone'] === 'info') out.tone = e['tone'];
    const rl = e['roll'] as Record<string, unknown> | undefined;
    if (typeof e['round'] === 'number' && e['round'] >= 1) out.round = Math.floor(e['round']);
    const fight = e['fight'] as Record<string, unknown> | undefined;
    if (fight && typeof fight === 'object' && typeof fight['rounds'] === 'number' && fight['rounds'] >= 0) out.fight = { rounds: Math.floor(fight['rounds']) };
    if (rl && typeof rl === 'object' && typeof rl['label'] === 'string' && typeof rl['total'] === 'number') {
      const mode = rl['mode'];
      out.roll = {
        label: rl['label'].slice(0, 120), total: rl['total'],
        detail: typeof rl['detail'] === 'string' ? rl['detail'].slice(0, 300) : '',
        nat: typeof rl['nat'] === 'number' ? rl['nat'] : null,
        ...(typeof rl['spec'] === 'string' ? { spec: rl['spec'].slice(0, 200) } : {}),
        ...(mode === 'normal' || mode === 'advantage' || mode === 'disadvantage' ? { mode } : {}),
        ...(typeof rl['physical'] === 'boolean' ? { physical: rl['physical'] } : {}),
        ...(typeof rl['crit'] === 'boolean' ? { crit: rl['crit'] } : {}),
      };
    }
    return [out];
  }).slice(-MAX_ENTRIES) : [];
  const nextId = Math.max(typeof r['nextId'] === 'number' ? r['nextId'] : 1, ...entries.map(e => e.id + 1), 1);
  return { v: 1, sessions, entries, nextId };
}
