import { Injectable, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { CHARACTERS, ARTIFICER, characterForSave } from '../../engine/characters';
import { CharacterDef } from '../../engine/defs';
import {
  RollAdvice, ac, acBreakdown, castable, focusReady, hpMax, incapacitated, isDead, isDying, moveLimit, moveRemaining, nums, numsNow, rollAdvice, rollExtras, speed, turnLeft,
} from '../../engine/derive';
import { ABILITIES, Condition, CONDITIONS, formatDuration } from '../../engine/core';
import { Action, apply } from '../../engine/engine';
import { RollMode, RollResult, countFaces, isD20Spec, parseSpec, roll } from '../../engine/dice';
import { readPhysical } from './physical';
import { CharacterState, fresh, restore } from '../../engine/state';
import { Journal, NewEntry, append, currentSession, emptyJournal, endSession, renameSession, restoreJournal, resumeSession, setSessionPaused, startSession } from '../../engine/journal';
import { LEGACY_KEYS, importLegacy, readBackup } from '../../engine/legacy';
import { KvStore } from '../platform/kv-store';
import { bridge } from '../platform/bridge';

export type Screen = 'play' | 'spells' | 'checks' | 'satchel' | 'companion' | 'journal' | 'sheet' | 'wiki' | 'library';
export const SCREENS: { id: Screen; label: (d: CharacterDef) => string; icon: string; key: string }[] = [
  { id: 'play', label: () => 'Play', icon: 'play', key: '1' },
  { id: 'spells', label: () => 'Spellbook', icon: 'book', key: '2' },
  { id: 'checks', label: () => 'Checks & saves', icon: 'dice', key: '3' },
  { id: 'satchel', label: () => 'Inventory & hands', icon: 'bag', key: '4' },
  { id: 'companion', label: d => d.cannon ? `${d.cannon.name}’s workshop` : 'Bard abilities', icon: 'cog', key: '5' },
  { id: 'journal', label: () => 'Session journal', icon: 'scroll', key: '6' },
  { id: 'sheet', label: () => 'Character sheet', icon: 'user', key: '7' },
  { id: 'wiki', label: () => 'Wiki', icon: 'search', key: '9' },
];

export type Overlay =
  | { kind: 'palette'; query?: string }
  | { kind: 'new-session' }
  | { kind: 'end-session' }
  | { kind: 'notes' }
  | { kind: 'attack' }
  | { kind: 'rest'; rest: 'short' | 'long' }
  | { kind: 'time'; seconds?: number }
  | { kind: 'condition' }
  | { kind: 'backups' }
  | { kind: 'cannon' }
  | { kind: 'effect' };

export interface TrayRoll {
  id: number;
  round?: number;
  label: string;
  spec: string;
  total: number;
  detail: string;
  nat: number | null;
  mode: RollMode;
  physical: boolean;
  crit: boolean;
}

export interface Toast { id: number; text: string; tone: 'info' | 'bad' | 'good'; undo: boolean }

// Follow-up rolls stay on the board across lookups, but never persist into another session.
export interface Resolving {
  key: string;
  slot?: number;
  wand?: string | null;
  thrown?: boolean;
  target?: 'self' | 'other';
  total?: number;
  hit?: Pick<RollResult, 'total' | 'd20' | 'detail'>;
  damage?: Pick<RollResult, 'total' | 'crit' | 'detail'>;
}
interface HistoryStep { action?: Action['type']; state: CharacterState; label: string; resolving: Resolving | null; flashCheck: number | null }

export interface RollRequest {
  label: string;
  spec: string;
  mode?: RollMode;
  crit?: boolean;
  /** Death saves and engine-scored healing need the actual faces. */
  requireFaces?: boolean;
  /** Hit Dice and Song of Rest produce their own journal rolls through the engine. */
  engineFace?: boolean;
  /** A roll made immediately after a successful action can offer to reverse that action. */
  undoAction?: 'cast' | 'attack' | 'use' | 'activation' | 'combat start' | 'hide';
  /** Only to-hit and damage rolls for this specific card update its result. */
  card?: { key: string; step: 'hit' | 'damage' };
  /** Called with the result (digital or physical). */
  then?: (r: RollResult) => void;
}

export interface Settings {
  skin: 'system' | 'dark' | 'light'; sidebar: boolean; physical: boolean;
  /** Single-key shortcuts (A, B, R, H, E, N, −, +). Off for speech input or a shared keyboard. */
  keys: boolean;
  /** The rest of the party, offered wherever a feature targets an ally (Bardic Inspiration, Healing Word). */
  party: string[];
}
export interface Profile { campaign: string; lastPlayed: string | null; party?: string[]; quickSkills?: string[] }

function cleanParty(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((p): p is string => typeof p === 'string').map(p => p.trim().slice(0, 40)).filter(Boolean))].slice(0, 12) : [];
}

const K = {
  active: 'fg.active',
  settings: 'fg.settings',
  state: (id: string) => `fg.state.${id}`,
  journal: (id: string) => `fg.journal.${id}`,
  dice: (id: string) => `fg.dice.${id}`,
  profile: (id: string) => `fg.profile.${id}`,
  session: (id: string, n: number) => `fg.session.${id}.${n}`,
  migrated: 'fg.migrated',
};

interface SessionSave { state: CharacterState; dice: Record<string, number[]> }

@Injectable({ providedIn: 'root' })
export class Game {
  private readonly kv = inject(KvStore);
  private readonly injector = inject(Injector);
  readonly saveFailed = this.kv.saveFailed;
  readonly native = bridge();
  readonly window: 'main' | 'hud' = this.native?.window ?? (typeof location !== 'undefined' && new URLSearchParams(location.search).get('window') === 'hud' ? 'hud' : 'main');
  readonly platform: 'darwin' | 'win32' | 'linux' | 'web' = this.native?.platform ?? 'web';
  readonly characters = CHARACTERS;

  readonly settings = signal<Settings>({ skin: 'system', sidebar: true, physical: false, keys: true, party: [] });
  private readonly systemDark = signal(typeof matchMedia === 'undefined' || matchMedia('(prefers-color-scheme: dark)').matches);
  readonly skin = computed<'dark' | 'light'>(() => { const s = this.settings().skin; return s === 'system' ? (this.systemDark() ? 'dark' : 'light') : s; });

  readonly edit = signal(false);
  readonly selectedSpell = signal<string | null>(null);
  readonly boardRevision = signal(0);
  readonly backStack = signal<Screen[]>([]);
  readonly forwardStack = signal<Screen[]>([]);
  /** Keep the current board mounted during a reference lookup, including unresolved rolls. */
  readonly board = signal<Screen>('play');
  readonly screen = signal<Screen>('play');
  readonly overlay = signal<Overlay | null>(null);
  /** The HUD window is open (always true inside the HUD window itself). */
  readonly hudOpen = signal(this.window === 'hud');

  /** Save id, distinct from def().id when a character has several games. */
  readonly activeId = signal<string>(ARTIFICER.id);
  readonly def = computed<CharacterDef>(() => characterForSave(this.activeId()) ?? ARTIFICER);
  readonly state = signal<CharacterState>(fresh(ARTIFICER));
  readonly journal = signal<Journal>(emptyJournal());
  readonly dice = signal<Record<string, number[]>>({});
  readonly profiles = signal<Record<string, Profile>>({});

  readonly saves = computed(() => Object.entries(this.profiles()).map(([id, profile]) => ({
    id, def: characterForSave(id)!, profile,
  })));
  readonly campaign = computed(() => this.profiles()[this.activeId()]?.campaign ?? this.def().campaign);
  readonly party = computed(() => this.profiles()[this.activeId()]?.party ?? this.settings().party);

  /** The character's numbers as they are now (an item bonus counts only while the item is in the satchel). */
  readonly n = computed(() => numsNow(this.def(), this.state()));
  readonly hpMax = computed(() => hpMax(this.def(), this.state()));
  readonly ac = computed(() => ac(this.def(), this.state()));
  readonly acParts = computed(() => acBreakdown(this.def(), this.state()));
  readonly speed = computed(() => speed(this.def(), this.state()));
  readonly moveLimit = computed(() => moveLimit(this.def(), this.state()));
  readonly moveLeft = computed(() => moveRemaining(this.def(), this.state()));
  readonly turn = computed(() => turnLeft(this.def(), this.state()));
  readonly castable = computed(() => castable(this.def(), this.state()));
  readonly focusReady = computed(() => focusReady(this.def(), this.state()));
  readonly combat = computed(() => this.state().combat);
  readonly myTurn = computed(() => !!this.state().combat?.turn);
  readonly down = computed(() => this.state().hp <= 0);
  readonly dying = computed(() => isDying(this.state()));
  readonly deathSaveDue = computed(() => this.dying() && (!this.combat() || !!this.combat()?.deathSaveDue));
  readonly dead = computed(() => isDead(this.state()));
  readonly incapacitated = computed(() => incapacitated(this.state()));
  readonly now = computed(() => this.state().clock.now);
  readonly session = computed(() => currentSession(this.journal()));

  /** Only decode archived boards when the session list or character changes. */
  private readonly sessionList = computed(() => this.journal().sessions);
  readonly savedSessions = computed(() => {
    const id = this.activeId();
    return [...this.sessionList()].reverse().flatMap(s => {
      if (!s.endedReal) return [];
      // A legacy ended session can still own the current board until its first switch.
      const saved = this.kv.json<SessionSave>(K.session(id, s.n));
      const legacy = this.sessionList().at(-1) === s && !this.sessionList().some(item => !item.endedReal);
      const state = saved?.state ?? (legacy ? this.state() : null);
      if (!state || state.id !== this.def().id || !Number.isFinite(state.hp)) return [];
      const round = state.combat?.round;
      const status = round == null ? '' : round ? ' · Round ' + round : ' · In combat';
      return [{ n: s.n, title: s.title, detail: state.hp + ' HP' + status }];
    });
  });

  readonly toasts = signal<Toast[]>([]);
  /** Text for the shell's polite live region (screen changes and other things a screen reader should hear). */
  readonly announcement = signal('');
  announce(text: string): void { this.announcement.set(''); setTimeout(() => this.announcement.set(text)); }
  /** One history for the HUD and the board. Include only rolls from the active session. */
  readonly tray = computed<TrayRoll[]>(() => {
    const session = this.session();
    if (!session) return [];
    const entries = this.journal().entries;
    const recent: TrayRoll[] = [];
    for (let i = entries.length - 1; i >= 0 && recent.length < 20; i--) {
      const e = entries[i], r = e.roll;
      if (e.session !== session.n || !r) continue;
      recent.push({
        id: e.id, round: e.round, label: r.label, total: r.total, detail: r.detail, nat: r.nat ?? null,
        spec: r.spec ?? '', mode: r.mode ?? 'normal', physical: !!r.physical, crit: !!r.crit,
      });
    }
    return recent;
  });
  readonly rollMode = signal<RollMode>('normal');
  readonly pendingPhysical = signal<(RollRequest & { undoStep?: HistoryStep }) | null>(null);
  readonly physicalUndo = computed(() => {
    const p = this.pendingPhysical();
    return p?.undoStep && p.undoStep === this.lastStep() ? p.undoAction : null;
  });
  readonly lastRoll = computed(() => this.tray()[0] ?? null);
  /** The last roll as a sentence for screen readers: "Stealth 17, natural 20. d20 12 + 5". */
  readonly rollSpeech = computed(() => {
    const r = this.lastRoll();
    if (!r) return '';
    const nat = r.nat === 20 ? ', natural 20' : r.nat === 1 ? ', natural 1' : '';
    return `${r.label} ${r.total}${nat}. ${r.detail}`;
  });

  readonly resolving = signal<Resolving | null>(null);
  /** Identity of the check that received Flash, so Undo and Redo update its displayed total. */
  readonly flashCheck = signal<number | null>(null);
  private undoStack: HistoryStep[] = [];
  private redoStack: HistoryStep[] = [];
  private readonly lastStep = signal<HistoryStep | undefined>(undefined);
  readonly lastAction = computed(() => this.lastStep()?.action);
  readonly canUndo = computed(() => !!this.lastStep());
  readonly canRedo = signal(false);
  readonly undoLabel = computed(() => this.lastStep()?.label ?? null);
  private seq = 1;
  // The engine replaces these objects on each change. An incoming snapshot is already
  // saved, even if restore() normalised it or reordered its JSON keys.
  private saved: { state?: CharacterState; journal?: Journal; dice?: SessionSave['dice'] } = {};

  constructor() {
    if (typeof matchMedia !== 'undefined') matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', e => this.systemDark.set(e.matches));
    this.migrateLegacy();
    this.reloadAll();

    effect(() => this.persist(false));
    effect(() => this.kv.setJson(K.settings, this.settings()));
    effect(() => { if (typeof document !== 'undefined') document.documentElement.dataset['skin'] = this.skin(); });

    this.kv.onExternal(key => this.onExternal(key));
    this.native?.windows.onHudChange(open => this.hudOpen.set(open));
  }

  // ── Loading ─────────────────────────────────────────────────────

  private loadSettings(): void {
    const settings = this.kv.json<Partial<Settings>>(K.settings) ?? {};
    this.setSettings({
      skin: settings.skin === 'dark' || settings.skin === 'light' ? settings.skin : 'system',
      sidebar: settings.sidebar !== false, physical: settings.physical === true, keys: settings.keys !== false,
      party: cleanParty(settings.party),
    });
  }

  private loadProfiles(): void {
    const ids = new Set(CHARACTERS.map(c => c.id));
    for (const prefix of ['fg.profile.', 'fg.state.']) {
      for (const key of this.kv.keys(prefix)) {
        const id = key.slice(prefix.length);
        if (characterForSave(id)) ids.add(id);
      }
    }
    this.profiles.set(Object.fromEntries([...ids].map(id => [id, this.readProfile(id)])));
  }

  private readProfile(id: string): Profile {
    const def = characterForSave(id)!;
    const p = this.kv.json<Partial<Profile>>(K.profile(id));
    return {
      // Original saves inherit the old shared party until edited.
      ...(Array.isArray(p?.quickSkills) ? { quickSkills: p.quickSkills.filter(k => typeof k === 'string').slice(0, 5) } : {}),
      party: p?.party === undefined && id === def.id ? undefined : cleanParty(p?.party),
      campaign: typeof p?.campaign === 'string' && p.campaign.trim() ? p.campaign.slice(0, 80) : def.campaign,
      lastPlayed: typeof p?.lastPlayed === 'string' ? p.lastPlayed : null,
    };
  }

  stateOf(id: string): CharacterState {
    const def = characterForSave(id) ?? ARTIFICER;
    if (id === this.activeId()) return this.state();
    return restore(def, this.kv.json(K.state(id)), nums(def).sanityMax);
  }

  journalOf(id: string): Journal {
    return id === this.activeId() ? this.journal() : restoreJournal(this.kv.json(K.journal(id)));
  }

  private load(id: string): void {
    const def = characterForSave(id) ?? ARTIFICER;
    this.saved = {};
    if (!Object.hasOwn(this.profiles(), id)) id = def.id;
    this.activeId.set(id);
    this.state.set(restore(def, this.kv.json(K.state(id)), nums(def).sanityMax));
    this.journal.set(restoreJournal(this.kv.json(K.journal(id))));
    const dice = this.kv.json<Record<string, number[]>>(K.dice(id));
    this.dice.set(dice && typeof dice === 'object' ? dice : {});
    this.resetSessionUI();
  }

  private resetSessionUI(): void {
    this.overlay.set(null);
    this.boardRevision.update(n => n + 1);
    this.flashCheck.set(null);
    this.selectedSpell.set(null);
    this.backStack.set([]);
    this.forwardStack.set([]);
    this.edit.set(false);
    this.clearHistory();
    this.rollMode.set('normal');
    this.toasts.set([]);
  }

  private clearHistory(keepCard = false): void {
    this.undoStack = []; this.redoStack = [];
    this.syncUndo();
    if (!keepCard) this.resolving.set(null);
    const pending = this.pendingPhysical();
    if (!pending) return;
    if (keepCard && pending.card && pending.card.key === this.resolving()?.key) return;
    this.cancelPhysical();
  }

  /** Explicit saves also retry previously failed writes. */
  private persist(force = true): void {
    const id = untracked(this.activeId);
    const state = this.state(), journal = this.journal(), dice = this.dice();
    if (force || state !== this.saved.state) this.kv.setJson(K.state(id), state);
    if (force || journal !== this.saved.journal) this.kv.setJson(K.journal(id), journal);
    if (force || dice !== this.saved.dice) this.kv.setJson(K.dice(id), dice);
    this.saved = { state, journal, dice };
  }

  private onExternal(key: string): void {
    const id = this.activeId();
    if (key === K.settings) this.loadSettings();
    else if (key === K.state(id)) {
      const before = this.state();
      const next = restore(this.def(), this.kv.json(key), this.n().sanityMax);
      this.saved.state = next;
      this.state.set(next);
      // Typing a note in the main window shouldn't interrupt a pending HUD die or clear its Undo.
      if (before.notes !== next.notes && JSON.stringify({ ...before, notes: next.notes }) === JSON.stringify(next)) return;
      // Never undo another window's play. An HP edit can still leave our attack in progress.
      const a = before.combat, b = next.combat;
      const sameTurn = a?.startedAt === b?.startedAt && a?.round === b?.round && a?.turn === b?.turn;
      const keepCard = !!this.resolving() && sameTurn && next.hp > 0 && !isDead(next)
        && a?.lastAction === b?.lastAction && a?.lastBonus === b?.lastBonus && a?.lastReaction === b?.lastReaction;
      const pending = this.pendingPhysical();
      this.clearHistory(keepCard);
      // An old hit sheet can no longer safely undo or resolve another window's saving throw.
      const hit = this.overlay()?.kind === 'attack';
      if (hit) this.close();
      if (hit || (pending && !this.pendingPhysical())) {
        this.toast('Board updated in the other window. Check the current HP and pending saves.', 'info', false, 6500);
      }
    }
    else if (key === K.journal(id)) {
      const journal = restoreJournal(this.kv.json(key));
      if (this.session()?.n !== currentSession(journal)?.n) this.resetSessionUI();
      this.saved.journal = journal;
      this.journal.set(journal);
    }
    else if (key === K.dice(id)) {
      this.saved.dice = this.kv.json(key) ?? {};
      this.dice.set(this.saved.dice);
    }
    else if (key === K.active) { const next = this.kv.get(K.active) ?? ARTIFICER.id; if (next !== id && characterForSave(next)) this.load(next); }
    else if (key.startsWith('fg.profile.') || key.startsWith('fg.state.')) {
      this.loadProfiles();
      // A restore can deliver the active key before its profile.
      const next = this.kv.get(K.active);
      if (next && next !== id && Object.hasOwn(this.profiles(), next)) this.load(next);
    }
  }

  /** First run in a browser that still holds the old app's saves: bring them over. */
  private migrateLegacy(): void {
    if (this.kv.get(K.migrated) || this.kv.keys('fg.state.').length) return;
    const data = this.kv.all();
    if (!data[LEGACY_KEYS.artificer] && !data[LEGACY_KEYS.sheets]) return;
    const r = importLegacy(data);
    this.writeImport(r);
    this.kv.set(K.migrated, new Date().toISOString());
    this.pendingNotes = r.notes;
  }
  private pendingNotes: string[] = [];
  takeStartupNotes(): string[] { const n = this.pendingNotes; this.pendingNotes = []; return n; }

  private writeImport(r: ReturnType<typeof importLegacy>): void {
    for (const [id, s] of Object.entries(r.states)) this.kv.setJson(K.state(id), s);
    for (const [id, j] of Object.entries(r.journals)) this.kv.setJson(K.journal(id), j);
    for (const [id, d] of Object.entries(r.dice)) this.kv.setJson(K.dice(id), d);
    if (r.active) this.kv.set(K.active, r.active);
  }

  // ── Actions ─────────────────────────────────────────────────────

  /**
   * Run an engine action. Returns true when it applied.
   * `quiet`: a small correction, no toast for the event (a rules notice still shows).
   * `inline`: the caller shows the result and any notice itself (the hit sheet), so no toast at all.
   */
  act(action: Action, opts: { label?: string; quiet?: boolean; inline?: boolean } = {}): boolean {
    if (action.type === 'endTurn' && this.deathSaveDue() && this.combat()?.turn) {
      this.toast('Roll your death save before ending this turn.', 'bad');
      return false;
    }
    const before = this.state();
    const r = apply(this.def(), before, action);
    if (!r.ok) {
      const why = r.error ?? 'That isn’t possible right now.';
      this.toast(why, 'bad', false, 7000);
      // A refusal is part of what happened at the table: keep it where it can be read later.
      this.log([{ kind: 'refused', text: why, at: before.clock.now, tone: 'bad' }]);
      return false;
    }
    // Notes are text editing, not play: no session, journal entry or undo step.
    if (action.type === 'setNotes') { this.state.set(r.state); return true; }
    this.ensureSession();
    const label = opts.label ?? r.events[0]?.text ?? action.type;
    this.undoStack.push({ action: action.type, state: before, label, resolving: this.resolving(), flashCheck: this.flashCheck() });
    if (before.combat?.turn !== r.state.combat?.turn || r.state.hp <= 0 || isDead(r.state)) this.resolving.set(null);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.state.set(r.state);
    this.syncUndo();
    const entries: NewEntry[] = [
      ...r.events.map(e => ({ kind: e.kind, text: e.text, at: e.at, ...(e.tone ? { tone: e.tone } : {}), ...(e.fight ? { fight: e.fight } : {}) })),
      ...r.rolls.map(x => ({ kind: 'roll' as const, text: `${x.label}: ${x.total}`, at: r.state.clock.now, roll: { label: x.label, total: x.total, detail: x.detail, nat: null, ...(x.physical ? { physical: true } : {}) } })),
    ];
    this.log(entries);
    // One toast per action: what happened, then the rule it triggers.
    if (!opts.inline) {
      const said = opts.quiet ? '' : r.events.map(e => e.text).slice(0, 2).join(' ') || label;
      const text = [said, r.notice ?? ''].filter(Boolean).join(' ');
      if (text) this.toast(text, 'info', !opts.quiet, r.notice ? 9000 : 4200);
    }
    this.touchProfile();
    return true;
  }

  undo(): void {
    const last = this.undoStack.pop();
    if (!last) return;
    this.redoStack.push({ action: last.action, state: this.state(), label: last.label, resolving: this.resolving(), flashCheck: this.flashCheck() });
    this.resolving.set(last.resolving);
    this.flashCheck.set(last.flashCheck);
    this.cancelPhysical();
    this.state.set({ ...last.state, notes: this.state().notes });
    this.syncUndo();
    this.log([{ kind: 'edit', text: `Undid: ${last.label}`, at: last.state.clock.now }]);
    this.toast(`Undid: ${last.label}`, 'info', false, 2600);
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    this.undoStack.push({ action: next.action, state: this.state(), label: next.label, resolving: this.resolving(), flashCheck: this.flashCheck() });
    this.resolving.set(next.resolving);
    this.flashCheck.set(next.flashCheck);
    this.cancelPhysical();
    this.state.set({ ...next.state, notes: this.state().notes });
    this.syncUndo();
    this.log([{ kind: 'edit', text: `Redid: ${next.label}`, at: this.state().clock.now }]);
    this.toast(`Redid: ${next.label}`, 'info', false, 2600);
  }

  private syncUndo(): void {
    this.toasts.update(list => list.filter(t => !t.undo));
    this.lastStep.set(this.undoStack.at(-1));
    this.canRedo.set(this.redoStack.length > 0);
  }

  private ensureSession(): void {
    if (!this.session()) this.journal.set(startSession(this.journal(), this.now(), new Date()));
  }

  /** The active board still uses the original state and dice keys for HUD and save compatibility. */
  private archiveSession(now: Date): Journal {
    const j = this.journal();
    const open = currentSession(j);
    const last = j.sessions.at(-1);
    // Older versions kept the final board even after ending a session.
    const owner = open ?? (last && !this.kv.get(K.session(this.activeId(), last.n)) ? last : null);
    if (owner) {
      this.kv.setJson(K.session(this.activeId(), owner.n), { state: this.state(), dice: this.dice() });
      return endSession(j, this.now(), now);
    }
    // Preserve imports and pre-session notes that don't yet belong to a journal entry.
    if (JSON.stringify(this.state()) !== JSON.stringify(fresh(this.def(), this.n().sanityMax)) || Object.keys(this.dice()).length) {
      const previous = startSession(j, this.now(), now, 'Previous progress');
      this.kv.setJson(K.session(this.activeId(), currentSession(previous)!.n), { state: this.state(), dice: this.dice() });
      return endSession(previous, this.now(), now);
    }
    return j;
  }

  canResume(n: number, id = this.activeId()): boolean {
    const j = this.journalOf(id);
    const open = currentSession(j);
    return open?.n === n || !!this.kv.get(K.session(id, n)) || (!open && j.sessions.at(-1)?.n === n);
  }

  private setBoard(journal: Journal, state: CharacterState, dice: SessionSave['dice']): void {
    this.resetSessionUI();
    this.state.set(state);
    this.dice.set(dice);
    this.journal.set(journal);
    this.persist();
  }

  startSession(title = ''): void {
    const now = new Date();
    const j = this.archiveSession(now);
    const state = fresh(this.def(), this.n().sanityMax);
    this.setBoard(startSession(j, state.clock.now, now, title), state, {});
    this.toast(`Session ${this.session()!.n} started with fresh stats.`, 'good');
  }

  endSession(): void {
    const s = this.session();
    if (!s) return;
    this.setBoard(this.archiveSession(new Date()), fresh(this.def(), this.n().sanityMax), {});
    this.toast(`Session ${s.n} saved. Resume it from the session menu.`);
  }

  selectSession(n: number): void {
    if (this.session()?.n === n) { this.go('play'); return; }
    if (!this.journal().sessions.some(s => s.n === n) || !this.canResume(n)) return;
    const now = new Date();
    const j = this.archiveSession(now);
    const save = this.kv.json<SessionSave>(K.session(this.activeId(), n));
    if (!save || save.state?.id !== this.def().id || !Number.isFinite(save.state.hp)) {
      this.toast('Could not load this session’s stats.', 'bad');
      return;
    }
    const state = restore(this.def(), save.state, this.n().sanityMax);
    this.setBoard(resumeSession(j, n, state.clock.now, now), state, save.dice);
    this.go('play');
    this.toast(`Resumed session ${n} · ${state.hp}/${this.hpMax()} HP`, 'good');
  }

  renameSession(n: number, title: string): void { this.journal.set(renameSession(this.journal(), n, title)); }

  logNote(note: string): void {
    const text = note.trim();
    if (!text || text.length > 500) return;
    this.ensureSession();
    this.log([{ kind: 'memo', text, at: this.now() }]);
    if (this.overlay()?.kind !== 'notes') this.toast('Added to the session journal.', 'good', false, 2500);
  }

  log(entries: NewEntry[]): void {
    if (!entries.length) return;
    const round = this.state().combat?.round ?? 0;
    this.journal.set(append(this.journal(), round >= 1 ? entries.map(e => ({ round, ...e })) : entries, new Date()));
    // Publish the action and roll before another window can act on the previous frame.
    untracked(() => this.persist(false));
  }

  private touchProfile(): void {
    const id = this.activeId();
    const p = this.profiles()[id];
    const now = new Date().toISOString();
    if (p?.lastPlayed && Date.now() - Date.parse(p.lastPlayed) < 60_000) return;
    this.setProfile(id, { ...(p ?? { campaign: this.def().campaign }), lastPlayed: now });
  }

  setProfile(id: string, p: Profile): void {
    this.profiles.update(all => ({ ...all, [id]: p }));
    this.kv.setJson(K.profile(id), p);
  }

  // ── Common play helpers (shared by the board, keys, palette and HUD) ──

  /** A turn token was clicked or its key pressed: spend it, or give it back. */
  toggleToken(kind: 'action' | 'bonus' | 'reaction'): void {
    const c = this.state().combat;
    const label = kind === 'action' ? 'Action' : kind === 'bonus' ? 'Bonus action' : 'Reaction';
    if (!c) { this.toast(`${label}s are tracked in combat. Start combat from the Play board.`, 'info', false); return; }
    if (c.surprised || this.incapacitated() || (!c.turn && kind !== 'reaction')) return;
    if (c[kind]) this.act({ type: 'editTurn', field: kind, used: false }, { label: `${label} restored` });
    else this.act({ type: 'useTurn', kind, label: 'Something else' }, { label: `${label} spent` });
  }

  damage(amount: number, source?: string): boolean { return amount > 0 && this.act({ type: 'damage', amount, ...(source ? { source } : {}) }); }
  heal(amount: number, source?: string): boolean { return amount > 0 && this.act({ type: 'heal', amount, ...(source ? { source } : {}) }); }

  /** d20 + bonus, plus the dice and flat bonuses effects add to this roll (Bless +1d4, cover +2). */
  d20Spec(bonus: number, advice?: RollAdvice): string {
    const extra = rollExtras(advice);
    return `1d20${bonus >= 0 ? '+' : ''}${bonus}${extra}`;
  }

  /** Use the same effects for spell and cannon attacks from any board. */
  attackRoll(base: string, melee = false): Pick<RollRequest, 'spec' | 'mode'> {
    const advice = rollAdvice(this.state(), melee ? 'attack' : 'ranged-attack');
    return { spec: base + rollExtras(advice), ...(this.rollMode() === 'normal' ? { mode: advice.mode } : {}) };
  }

  /** All three ways to leave a short rest resolve the song and the transition as one undoable action. */
  moveOn(action: Extract<Action, { type: 'finishRest' | 'advance' | 'startCombat' }>, after?: () => void): void {
    const rest = this.state().rest;
    const finish = (songFace?: number) => {
      const label = !rest ? undefined : action.type === 'advance' ? 'Finish rest and advance ' + formatDuration(action.seconds)
        : action.type === 'startCombat' ? 'Finish rest and start combat' : 'Finish short rest';
      if (this.act({ ...action, songFace }, { label })) after?.();
    };
    if (rest?.song && rest.spent && !rest.songUsed && this.settings().physical) {
      this.roll({ label: 'Song of Rest', spec: rest.song, requireFaces: true, engineFace: true, then: r => finish(r.total) });
    } else finish();
  }

  /** Roll a concentration save for the oldest pending DC and resolve it. */
  rollConcSave(): void {
    const dc = this.state().concSaves[0];
    if (dc === undefined) return;
    const advice = rollAdvice(this.state(), 'save', 'con', { def: this.def() });
    this.roll({
      label: `CON save · keep ${this.state().conc?.spell ?? 'concentration'} (DC ${dc})`,
      spec: this.d20Spec(this.n().saves.con, advice),
      ...(advice.mode !== 'normal' && this.rollMode() === 'normal' ? { mode: advice.mode } : {}),
      then: r => this.act({ type: 'concSave', success: r.total >= dc }),
    });
  }

  /** The repeat save against a condition (Hold Person at the end of your turn). */
  rollConditionSave(condition: Condition): void {
    const due = this.state().conditionSaves.find(x => x.condition === condition);
    if (!due) return;
    const advice = rollAdvice(this.state(), 'save', due.ability, { def: this.def(), vs: condition, vsMagic: due.magic });
    const name = CONDITIONS.find(c => c.id === condition)?.name ?? condition;
    const ab = ABILITIES.find(a => a.id === due.ability)?.short ?? due.ability.toUpperCase();
    this.roll({
      label: `${ab} save · end ${name.toLowerCase()} (DC ${due.dc})`,
      spec: this.d20Spec(this.n().saves[due.ability], advice),
      ...(advice.mode !== 'normal' && this.rollMode() === 'normal' ? { mode: advice.mode } : {}),
      then: r => this.act({ type: 'conditionSave', condition, success: r.total >= due.dc }),
    });
  }

  rollDeathSave(manual = false): void {
    if (!this.deathSaveDue()) return;
    const advice = rollAdvice(this.state(), 'death');
    // Bless and the like add a die; the engine adds the flat save bonus itself.
    const dice = rollExtras(advice);
    this.roll({
      label: 'Death save', spec: `1d20${dice}`, requireFaces: true,
      ...(this.rollMode() === 'normal' ? { mode: advice.mode } : {}),
      then: r => this.act({ type: 'deathSave', natural: r.d20 ?? r.total, ...(dice ? { bonus: r.total - (r.d20 ?? r.total) } : {}) }),
    }, manual);
  }

  // ── Rolling ─────────────────────────────────────────────────────

  /** Roll with the tray's mode. With physical dice on, asks for the faces instead and returns null. */
  roll(req: RollRequest, manual = false): RollResult | null {
    if (this.pendingPhysical()) return null;
    const mode = isD20Spec(req.spec) ? req.mode ?? this.rollMode() : 'normal';
    if ((manual || this.settings().physical) && parseSpec(req.spec)?.terms.length) {
      this.pendingPhysical.set({ ...req, mode, undoStep: req.undoAction ? this.lastStep() : undefined });
      return null;
    }
    const r = roll(req.spec, { mode, crit: req.crit });
    if (!r) { this.toast(`Can’t roll “${req.spec}”.`, 'bad', false); return null; }
    this.recordRoll(req, r);
    req.then?.(r);
    if (mode !== 'normal' && !req.mode) this.rollMode.set('normal');
    return r;
  }

  /** Physical entry: individual faces ("12 18") or a total ("=23"). */
  submitPhysical(text: string): boolean {
    const req = this.pendingPhysical();
    if (!req) return false;
    const { result: r } = readPhysical(req, text);
    if (!r) return false;
    this.pendingPhysical.set(null);
    if (req.mode !== 'normal') this.rollMode.set('normal');
    if (!req.engineFace) this.recordRoll(req, r);
    req.then?.(r);
    return true;
  }

  undoPhysical(): void {
    if (this.physicalUndo()) this.undo();
  }

  skipPhysical(): void {
    const paid = this.pendingPhysical()?.undoAction;
    this.cancelPhysical();
    if (paid) this.toast(paid === 'combat start' ? 'Combat started without initiative.' : 'Roll skipped. Your action still counts.', 'info', false, 3000);
  }

  cancelPhysical(): void { this.pendingPhysical.set(null); }

  private recordRoll(req: RollRequest, r: RollResult): void {
    const { label, card } = req;
    const roll = { label, total: r.total, detail: r.detail, nat: r.d20, spec: r.spec, mode: r.mode, physical: r.physical, crit: r.crit };
    if (r.dice.length) this.dice.set(countFaces(this.dice(), r));
    this.ensureSession();
    this.log([{ kind: 'roll', text: label + ': ' + r.total, at: this.now(), roll }]);
    const current = this.resolving();
    if (card && current?.key === card.key) {
      const { total, detail, d20, crit } = r;
      this.resolving.set(card.step === 'hit'
        ? { ...current, hit: { total, detail, d20 }, damage: undefined }
        : { ...current, damage: { total, detail, crit: !!req.crit || crit } });
    }
  }

  // ── Toasts ──────────────────────────────────────────────────────

  /** While the pointer or focus is on a toast, none of them time out. */
  private heldToast: number | null = null;
  holdToasts(id: number | null): void { this.heldToast = id; }

  toast(text: string, tone: Toast['tone'] = 'info', undo = false, ms = 4200): void {
    const id = this.seq++;
    // The same words twice is one toast; a newer undoable action replaces the older one's Undo.
    this.toasts.update(list => [...list.filter(t => !(undo && t.undo) && t.text !== text), { id, text, tone, undo }].slice(-3));
    const expire = (): void => {
      if (this.toasts().some(t => t.id === this.heldToast)) { setTimeout(expire, 1200); return; }
      this.toasts.update(list => list.filter(t => t.id !== id));
    };
    setTimeout(expire, ms);
  }
  dismissToast(id: number): void { this.toasts.update(list => list.filter(t => t.id !== id)); }

  // ── Navigation & settings ───────────────────────────────────────

  openSpell(name: string): void {
    this.selectedSpell.set(name);
    this.go('spells');
  }

  navigate(direction: 'back' | 'forward'): void {
    const from = direction === 'back' ? this.backStack : this.forwardStack;
    const to = direction === 'back' ? this.forwardStack : this.backStack;
    const screen = from().at(-1);
    if (!screen) return;
    from.update(stack => stack.slice(0, -1));
    to.update(stack => [...stack, this.screen()]);
    this.overlay.set(null);
    if (screen !== 'wiki') this.board.set(screen);
    this.screen.set(screen);
  }

  go(screen: Screen, focusId?: string): void {
    if (screen === 'library') this.cancelPhysical();
    if (this.screen() !== screen) {
      this.backStack.update(stack => [...stack.slice(-29), this.screen()]);
      this.forwardStack.set([]);
    }
    if (screen !== 'wiki') this.board.set(screen);
    this.screen.set(screen);
    this.overlay.set(null);
    if (focusId) afterNextRender(() => {
      if (this.screen() !== screen || this.overlay()) return;
      const target = document.getElementById(focusId);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'center' });
    }, { injector: this.injector });
  }
  open(o: Overlay): void { this.overlay.set(o); }
  close(): void { this.overlay.set(null); }
  setSettings(p: Partial<Settings>): void {
    if (p.physical === false) this.cancelPhysical();
    this.settings.update(s => ({ ...s, ...p }));
  }
  toggleEdit(): void { this.edit.update(v => !v); this.toast(this.edit() ? 'Edit mode: click numbers to correct them. Play rules are off for edits.' : 'Back to play mode.', 'info', false, 2800); }

  setParty(party: string[]): void {
    const id = this.activeId();
    this.setProfile(id, { ...this.profiles()[id], party: cleanParty(party) });
  }

  nameTaken(def: CharacterDef, name: string, exceptId?: string): boolean {
    return this.saves().some(s => s.id !== exceptId && s.def.id === def.id && s.profile.campaign.toLowerCase() === name.toLowerCase());
  }

  newGame(def: CharacterDef, name: string): void {
    const campaign = name.trim().slice(0, 80);
    if (!campaign) { this.toast('Enter a game name.', 'bad'); return; }
    if (this.nameTaken(def, campaign)) {
      this.toast('Choose a different name for this game.', 'bad');
      return;
    }
    const suffix = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    const id = def.id + '.' + suffix;
    this.setProfile(id, { campaign, lastPlayed: null, party: [] });
    this.switchCharacter(id);
    this.startSession();
  }

  switchCharacter(id: string): void {
    if (!this.profiles()[id] || !characterForSave(id) || id === this.activeId()) { this.go('play'); return; }
    this.edit.set(false);
    this.journal.update(j => setSessionPaused(j, true));
    this.persist();
    this.load(id);
    this.journal.update(j => setSessionPaused(j, false));
    this.persist();
    this.kv.set(K.active, id);
    this.go('play');
  }

  toggleHud(): void {
    if (!this.native) { this.toast('The compact HUD is a desktop-app window.', 'info', false); return; }
    if (this.hudOpen()) this.native.windows.closeHud(); else this.native.windows.openHud();
  }

  // ── Backup ──────────────────────────────────────────────────────

  exportBundle(): string {
    this.persist();
    this.kv.setJson(K.settings, this.settings());
    this.kv.set(K.active, this.activeId());
    return JSON.stringify({ app: 'field-guide', kind: 'bundle', version: 1, exportedAt: new Date().toISOString(), data: this.kv.all('fg.') }, null, 2);
  }

  async exportToFile(): Promise<void> {
    const name = `field-guide-${new Date().toISOString().slice(0, 10)}.json`;
    if (this.native) {
      const path = await this.native.backups.exportFile(name, this.exportBundle());
      if (path) this.toast(`Exported to ${path}`, 'good', false);
      return;
    }
    const blob = new Blob([this.exportBundle()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async importFromFile(): Promise<void> {
    let text: string | null;
    try { text = this.native ? await this.native.backups.importFile() : await pickFile(); }
    catch { this.toast('Couldn’t read that backup. Choose a JSON file up to 5 MB.', 'bad'); return; }
    if (text === null) return;
    const r = await this.importText(text);
    this.toast(r.message, r.ok ? 'good' : 'bad', false, 7000);
  }

  /** Import a new-app bundle, an old Artificer export or an old localStorage dump. */
  async importText(text: string): Promise<{ ok: boolean; message: string }> {
    const b = readBackup(text);
    if (!b) return { ok: false, message: 'That file isn’t a Field Guide backup or an old-app export.' };
    const legacy = b.kind === 'bundle' || b.kind === 'snapshot' ? null : importLegacy(b.data);
    if (legacy && !Object.keys(legacy.states).length) return { ok: false, message: 'No characters found in that file.' };
    if (this.native) {
      try { await this.native.backups.snapshotNow(); }
      catch { return { ok: false, message: 'Couldn’t back up your current saves. Nothing was imported.' }; }
    }
    if (!legacy) {
      this.kv.replace('fg.', b.data);
      this.reloadAll();
      return { ok: true, message: 'Backup restored. Everything was replaced with the backup’s contents.' };
    }
    legacy.active ??= Object.keys(legacy.states)[0];
    this.writeImport(legacy);
    this.load(legacy.active);
    return { ok: true, message: legacy.notes.join(' ') };
  }

  reloadAll(): void {
    this.loadSettings();
    this.loadProfiles();
    this.load(this.kv.get(K.active) ?? ARTIFICER.id);
  }

  /** Restart a character from scratch (keeps the journal). */
  resetCharacter(): void {
    const def = this.def();
    const cur = this.state();
    this.undoStack.push({ state: cur, label: `Reset ${def.short}`, resolving: this.resolving(), flashCheck: this.flashCheck() });
    this.resolving.set(null);
    this.flashCheck.set(null);
    this.cancelPhysical();
    this.redoStack = [];
    this.state.set({ ...fresh(def, this.n().sanityMax), clock: { ...cur.clock }, notes: cur.notes });
    this.syncUndo();
    this.log([{ kind: 'edit', text: `${def.short} reset to a fresh, fully rested character.`, at: this.now() }]);
    this.toast(`${def.short} reset. Undo is available.`, 'info', true);
  }

}

function pickFile(): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.oncancel = () => resolve(null);
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f || f.size > 5_000_000) { reject(new Error('Invalid file size')); return; }
      f.text().then(resolve, reject);
    };
    input.click();
  });
}
