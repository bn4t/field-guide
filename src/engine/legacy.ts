/**
 * Import saves from the old browser app (the "Field Guide" PWA):
 *  - Artificer: localStorage key `field-guide-v1`, or an exported backup
 *    `{ app: 'field-guide', version: 2, state }`.
 *  - Bard and other sheets: `sheets-v1` = { [characterId]: SheetState }.
 *  - History: `field-guide-history-v1`; dice stats: `artificer-dice-stats-v1`.
 * The new app keeps everything under `fg.*` keys.
 */
import { CLOCK_START, CONDITIONS, Condition, MINUTE } from './core';
import { CharacterDef } from './defs';
import { nums } from './derive';
import { characterById, characterForSave, ARTIFICER } from './characters';
import { CharacterState, Effect, freshCombat, restore, validInventory } from './state';
import { Journal, JournalEntry, emptyJournal } from './journal';

export const LEGACY_KEYS = {
  artificer: 'field-guide-v1',
  sheets: 'sheets-v1',
  history: 'field-guide-history-v1',
  dice: 'artificer-dice-stats-v1',
  active: 'active-character-v1',
} as const;

export interface LegacyImport {
  states: Record<string, CharacterState>;
  journals: Record<string, Journal>;
  dice: Record<string, Record<string, number[]>>;
  active: string | null;
  notes: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const n = (v: unknown, fallback = 0) => typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const parse = (raw: string | undefined | null): unknown => { if (!raw) return undefined; try { return JSON.parse(raw); } catch { return undefined; } };

const HAND_MAP: Record<string, string> = {
  shield: 'shield', 'inventory:gear-wand': 'wand', 'inventory:gear-crossbow': 'crossbow', 'inventory:gear-hammer': 'hammer',
  'tool:thieves': 'thieves', 'tool:tinkers': 'tinkers', 'tool:smiths': 'smiths', 'tool:alchemists': 'alchemists', cannon: 'cannon',
};

const condition = (v: unknown): Condition | null => {
  if (typeof v !== 'string') return null;
  const id = v.toLowerCase();
  return CONDITIONS.some(c => c.id === id) ? id as Condition : null;
};

/** Convert the old Artificer save (field-guide-v1 shape) to the new state. */
export function fromArtificer(p: Record<string, unknown>, def: CharacterDef = ARTIFICER): { state: CharacterState; notes: string[] } {
  const notes: string[] = [];
  const now = CLOCK_START + Math.round(n(p['elapsedMinutes']) * MINUTE);
  const level = n(p['level'], 5);
  if (level !== def.level) notes.push(`The old save was level ${level}; the new app tracks Artificer at level ${def.level}. Check HP and hit dice.`);
  const spellNames = new Set(def.spells.map(s => s.name));
  const concName = typeof p['conc'] === 'string' && spellNames.has(p['conc']) ? p['conc'] : null;
  if (typeof p['conc'] === 'string' && !concName) notes.push(`Concentration on “${p['conc']}” wasn’t carried over.`);
  const concSaves = [p['concSaveDc'], ...(Array.isArray(p['pendingConcSaveDcs']) ? p['pendingConcSaveDcs'] : [])].filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  const effects: Partial<Effect>[] = [];
  if (Array.isArray(p['timedEffects'])) for (const e of p['timedEffects']) {
    if (isObj(e) && typeof e['name'] === 'string' && n(e['remainingMinutes']) > 0) effects.push({ id: `fx-legacy-${effects.length}`, name: e['name'], tag: 'custom', startedAt: now, endsAt: now + Math.round(n(e['remainingMinutes']) * MINUTE) });
  }
  if (p['shield'] === true) effects.push({ id: 'fx-legacy-shield', name: 'Shield', tag: 'shield', startedAt: now, endsAt: now + 6, until: 'start-of-turn', ac: 5 });
  if (p['dodging'] === true) effects.push({ id: 'fx-legacy-dodge', name: 'Dodge', tag: 'dodge', startedAt: now, endsAt: now + 6, until: 'start-of-turn' });
  if (typeof p['helping'] === 'string' && p['helping']) effects.push({ id: 'fx-legacy-help', name: `Helping ${p['helping']}`, tag: 'help', startedAt: now, endsAt: now + 6, until: 'start-of-turn' });
  const inventory = validInventory(p['inventory'], def.inventory);
  const mapHand = (h: unknown) => typeof h === 'string' ? HAND_MAP[h] ?? (h.startsWith('inventory:') ? h : null) : (h === null ? null : undefined);
  const cannonType = p['cannonType'];
  const cannonMinutes = Math.max(0, Math.min(60, n(p['cannonMinutes'], 60)));
  const combat = p['combat'] === true ? {
    ...freshCombat(now, p['surprised'] === true),
    round: 1, turn: p['turnActive'] === true,
    action: p['usedAction'] === true, bonus: p['usedBonus'] === true, reaction: p['usedReaction'] === true,
    object: p['objectInteractionUsed'] === true, draw: p['freeDrawUsed'] === true, stow: p['freeStowUsed'] === true,
    move: n(p['moveSpent']), dash: p['dashing'] === true, disengage: p['disengaging'] === true,
    lastAction: typeof p['lastAction'] === 'string' ? p['lastAction'] : null, lastBonus: typeof p['lastBonus'] === 'string' ? p['lastBonus'] : null, lastReaction: null,
    companionMoved: p['cannonMoved'] === true,
  } : null;
  const raw = {
    v: 1, id: def.id,
    hp: n(p['hp'], def.hpMax), temp: n(p['temp']), hitDice: n(p['hd'], def.level),
    death: { s: n(p['dsS']), f: n(p['dsF']), stable: false, dead: n(p['dsF']) >= 3, wakesAt: null },
    exhaustion: n(p['exhaustion']),
    conditions: (Array.isArray(p['conditions']) ? p['conditions'] : []).map(condition).filter((c): c is Condition => !!c).map(id => ({ id, endsAt: null, ...(id === 'invisible' && concName === 'Invisibility' && p['invisibilityTarget'] !== 'other' ? { source: 'spell:Invisibility' } : {}) })),
    inspiration: p['inspiration'] === true,
    slots: [n(p['s1'], 4), n(p['s2'], 3)],
    resources: { flash: n(p['flash'], 4), 'cannon-free': p['freeCannonUsed'] === true ? 0 : 1, bolts: 20 },
    ammoFired: {},
    prepared: Array.isArray(p['prepared']) ? p['prepared'] : def.defaultPrepared,
    conc: concName ? { spell: concName, slot: 0, startedAt: now, endsAt: typeof p['concMinutes'] === 'number' ? now + Math.round(p['concMinutes'] * MINUTE) : null, target: concName === 'Invisibility' ? (p['invisibilityTarget'] === 'other' ? 'other' : 'self') : null } : null,
    concSaves: concName ? concSaves : [],
    effects,
    clock: { now, lastLongRest: null, lastLongRestEnd: null },
    rest: null,
    combat,
    hands: { left: mapHand(p['heldLeft']) ?? (p['heldLeft'] === undefined ? def.startHands.left : null), right: mapHand(p['heldRight']) ?? (p['heldRight'] === undefined ? def.startHands.right : null) },
    inventory,
    cannon: cannonType === 'ballista' || cannonType === 'flame' || cannonType === 'protector' ? {
      form: cannonType, size: p['cannonSize'] === 'tiny' ? 'tiny' : 'small', hp: n(p['cannonHp'], 35), temp: n(p['cannonTemp']),
      createdAt: now - Math.round((60 - cannonMinutes) * MINUTE), endsAt: now + Math.round(cannonMinutes * MINUTE), inRange: p['withinCannonRange'] !== false,
    } : null,
    tinkered: Array.isArray(p['tinkeredObjects']) ? p['tinkeredObjects'].flatMap((t, i) => isObj(t) && typeof t['description'] === 'string' ? [{ id: `tinker-legacy-${i}`, text: t['description'], at: now }] : []) : [],
    hidden: p['hidden'] === true,
    grappling: typeof p['grapplingTarget'] === 'string' && p['grapplingTarget'] ? { target: p['grapplingTarget'], dragging: p['draggingGrappledTarget'] === true } : null,
    readied: typeof p['readiedAction'] === 'string' && !p['readiedSpell'] ? { trigger: '', response: p['readiedAction'], attack: p['readiedAttack'] === true, spell: null, at: now } : null,
    sanity: null,
    notes: typeof p['activeEffects'] === 'string' && p['activeEffects'].trim() ? `Other active effects (from the old app): ${p['activeEffects'].trim()}` : '',
    seq: 1000,
  };
  if (typeof p['readiedSpell'] === 'string') notes.push(`The readied ${p['readiedSpell']} was dropped.`);
  return { state: restore(def, raw), notes };
}

/** Convert an old generic sheet (sheets-v1 entry) to the new state. */
export function fromSheet(def: CharacterDef, p: Record<string, unknown>): { state: CharacterState; notes: string[] } {
  const notes: string[] = [];
  const now = CLOCK_START;
  const sp = typeof p['conc'] === 'string' ? def.spells.find(s => s.name === p['conc']) : undefined;
  if (typeof p['conc'] === 'string' && !sp) notes.push(`Concentration on “${p['conc']}” wasn’t carried over.`);
  const raw = {
    v: 1, id: def.id,
    hp: n(p['hp'], def.hpMax), temp: n(p['temp']), hitDice: n(p['hd'], def.level),
    death: { s: n(p['dsS']), f: n(p['dsF']), stable: false, dead: n(p['dsF']) >= 3, wakesAt: null },
    exhaustion: 0,
    conditions: (Array.isArray(p['conditions']) ? p['conditions'] : []).map(condition).filter((c): c is Condition => !!c).map(id => ({ id, endsAt: null })),
    inspiration: false,
    slots: Array.isArray(p['slots']) ? p['slots'] : def.spellcasting.slots,
    resources: isObj(p['res']) ? p['res'] : {},
    ammoFired: isObj(p['fired']) ? p['fired'] : {},
    prepared: [],
    conc: sp ? { spell: sp.name, slot: 0, startedAt: now, endsAt: sp.durationSec ? now + sp.durationSec : null, target: sp.selfInvisible ? 'other' : null } : null,
    concSaves: Array.isArray(p['concDcs']) ? p['concDcs'] : [],
    effects: [],
    clock: { now, lastLongRest: null, lastLongRestEnd: null },
    rest: null, combat: null,
    hands: def.startHands,
    inventory: def.inventory,
    cannon: null, tinkered: [], hidden: false, grappling: null, readied: null,
    sanity: typeof p['sanity'] === 'number' ? p['sanity'] : nums(def).sanityMax,
    notes: typeof p['notes'] === 'string' ? p['notes'] : '',
    seq: 1000,
  };
  if (sp) notes.push(`${def.short}’s concentration on ${sp.name} was restored with its full duration; adjust it on the clock if time has passed.`);
  return { state: restore(def, raw, nums(def).sanityMax), notes };
}

function historyJournal(raw: unknown): Journal | null {
  if (!Array.isArray(raw) || !raw.length) return null;
  const j = emptyJournal();
  const entries: JournalEntry[] = raw.flatMap((e, i) => isObj(e) && typeof e['description'] === 'string' ? [{
    id: i + 1, at: CLOCK_START, real: new Date(typeof e['id'] === 'number' && e['id'] > 1e12 ? e['id'] : 0).toISOString(),
    kind: 'legacy' as const, text: `${typeof e['time'] === 'string' ? `[${e['time']}] ` : ''}${e['description']}`.slice(0, 500), session: 0,
  }] : []).reverse();
  return { ...j, entries, nextId: entries.length + 1 };
}

function validDice(raw: unknown): Record<string, number[]> | null {
  if (!isObj(raw)) return null;
  const out: Record<string, number[]> = {};
  for (const [k, v] of Object.entries(raw)) {
    const sides = Number(k);
    if (Number.isInteger(sides) && sides >= 2 && sides <= 100 && Array.isArray(v) && v.length === sides && v.every(x => Number.isSafeInteger(x) && x >= 0)) out[k] = v as number[];
  }
  return Object.keys(out).length ? out : null;
}

/** Import every legacy key found in a localStorage-like map. */
export function importLegacy(data: Record<string, string>): LegacyImport {
  const out: LegacyImport = { states: {}, journals: {}, dice: {}, active: null, notes: [] };
  const artificer = parse(data[LEGACY_KEYS.artificer]);
  if (isObj(artificer)) {
    const r = fromArtificer(artificer);
    out.states['artificer'] = r.state;
    out.notes.push('Imported Artificer from the old app.', ...r.notes);
  }
  const sheets = parse(data[LEGACY_KEYS.sheets]);
  if (isObj(sheets)) for (const [id, sheet] of Object.entries(sheets)) {
    const def = characterById(id);
    if (!def || !isObj(sheet)) { out.notes.push(`Skipped unknown sheet “${id}”.`); continue; }
    const r = fromSheet(def, sheet);
    out.states[id] = r.state;
    out.notes.push(`Imported ${def.short} from the old app.`, ...r.notes);
  }
  const hist = historyJournal(parse(data[LEGACY_KEYS.history]));
  if (hist) { out.journals['artificer'] = hist; out.notes.push(`Imported ${hist.entries.length} history entries for Artificer.`); }
  const dice = validDice(parse(data[LEGACY_KEYS.dice]));
  if (dice) out.dice['artificer'] = dice;
  const active = data[LEGACY_KEYS.active];
  if (typeof active === 'string' && characterById(active)) out.active = active;
  return out;
}

export type BackupKind = 'bundle' | 'snapshot' | 'artificer-export' | 'storage-dump';

/**
 * Identify a backup file the user picked:
 *  - a new-app bundle/snapshot `{ app: 'field-guide', data: {key: value} }`
 *  - an old Artificer export `{ app: 'field-guide', version: 2, state }`
 *  - a raw localStorage dump `{ "field-guide-v1": "...", "sheets-v1": "..." }`
 * Returns the key/value map to import, or null when unrecognised.
 */
export function readBackup(text: string): { kind: BackupKind; data: Record<string, string> } | null {
  if (text.length > 5_000_000) return null;
  const raw = parse(text);
  if (!isObj(raw)) return null;
  if (raw['app'] === 'field-guide' && isObj(raw['data'])) {
    if (raw['version'] !== 1 || (raw['kind'] !== 'bundle' && raw['kind'] !== 'snapshot')) return null;
    // A restore replaces every save. Reject unreadable records before changing the store.
    const data: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw['data'])) {
      if (!key.startsWith('fg.')) continue;
      if (typeof value !== 'string') return null;
      if (key.startsWith('fg.state.') || key.startsWith('fg.session.')) {
        const session = key.startsWith('fg.session.');
        const record = parse(value);
        if (session && (!isObj(record) || !validSessionDice(record['dice']) || !/\.\d+$/.test(key))) return null;
        const state = session && isObj(record) ? record['state'] : record;
        const id = session ? key.slice('fg.session.'.length, key.lastIndexOf('.')) : key.slice('fg.state.'.length);
        const def = characterForSave(id);
        if (!def || !isObj(state) || state['v'] !== 1 || state['id'] !== def.id || !Number.isFinite(state['hp'])) return null;
      } else if (key.startsWith('fg.journal.')) {
        const journal = parse(value);
        if (!isObj(journal) || journal['v'] !== 1 || !Array.isArray(journal['sessions']) || !Array.isArray(journal['entries'])) return null;
      } else if (key.startsWith('fg.dice.')) {
        const dice = parse(value);
        if (!validSessionDice(dice)) return null;
      }
      data[key] = value;
    }
    if (!Object.keys(data).some(k => k.startsWith('fg.state.'))) return null;
    return { kind: raw['kind'], data };
  }
  if (raw['app'] === 'field-guide' && isObj(raw['state'])) return { kind: 'artificer-export', data: { [LEGACY_KEYS.artificer]: JSON.stringify(raw['state']) } };
  const values = Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string');
  if (values.some(([k]) => k === LEGACY_KEYS.artificer || k === LEGACY_KEYS.sheets || k.startsWith('fg.'))) return { kind: 'storage-dump', data: Object.fromEntries(values) };
  return null;
}

function validSessionDice(dice: unknown): boolean {
  return isObj(dice) && Object.entries(dice).every(([sides, counts]) => Array.isArray(counts) && counts.length === Number(sides) && counts.every(n => Number.isSafeInteger(n) && n >= 0));
}
