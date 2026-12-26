/**
 * "Strong options now": ranked option cards built from live state.
 *
 * Every card asks the engine (via `probe`) whether it works right now, so
 * refusal reasons, slot costs and the bonus-action spell rule come from the
 * rules engine rather than being re-derived here. Scores only order cards.
 */
import { Condition, MINUTE, formatDuration, ordinal } from '../../../engine/core';
import { AttackDef, CharacterDef, ResourceDef, ResourceUseDef, RollDef, SpellDef } from '../../../engine/defs';
import { Action } from '../../../engine/engine';
import {
  attackBonus, cannonMax, cannonToolsReady, castable, concRisk, damageSpec, firearmDie, focusReady, handItem, holds, hpMax, lowestSlot,
  rollAdvice, toolsReady,
} from '../../../engine/derive';
import { CharacterState } from '../../../engine/state';
import { Game, Resolving, RollRequest } from '../../game/game';
import { conditionName, d20Text, holderOf, left, rechargeText, stripTiming, useTimeTag } from './format';
import { Probe, probe } from './probe';

export type OptMode = 'turn' | 'react' | 'explore';
export type Economy = 'action' | 'bonus' | 'reaction' | 'other';
export type NoteTone = 'good' | 'warn' | 'conc' | 'info';

export interface OptNote { tone: NoteTone; icon: string; text: string }
/** What the player typed or ticked on the card. */
export interface OptInput { text: string; flag: boolean }
export interface OptBtn {
  label: string;
  /** Dice spec shown in mono after the label. */
  x?: string;
  icon?: string;
  pri?: boolean;
  ghost?: boolean;
  title?: string;
  run: (io: OptInput) => void;
}
export interface Opt {
  key: string;
  title: string;
  tag: string;
  tone: 'acc' | 'react' | 'plain';
  meta: string;
  spec: string;
  note: OptNote | null;
  btns: OptBtn[];
  score: number;
  /** Why it can't be used right now. Such cards only show under "all options". */
  off: string | null;
  economy: Economy;
  field?: { placeholder: string; label: string };
  flag?: string;
  /** Just used: stays first with its follow-up rolls. */
  resolving?: boolean;
  result?: Resolving;
  /** Put a used card away (its follow-up rolls are done). */
  done?: () => void;
}

export interface OptCtx {
  game: Game;
  def: CharacterDef;
  s: CharacterState;
  mode: OptMode;
  resolving: Resolving | null;
  resolve: (r: Resolving | null) => void;
}

const OFF = -1000;

// ── Entry points ──────────────────────────────────────────────────

type GroupedOpt = Opt & { category: 'attacks' | 'spells' | 'abilities' };

export function buildOptions(x: OptCtx): GroupedOpt[] {
  const out: GroupedOpt[] = [];
  const add = (category: GroupedOpt['category'], opt: Opt | null) => {
    if (!opt) return;
    if (opt.resolving) {
      opt.done = () => x.resolve(null);
      // The cost was paid already. A second attack being illegal doesn't block its damage roll.
      opt.off = null;
      if (opt.note?.tone === 'warn') opt.note = null;
      const result = x.resolving;
      if (result?.hit || result?.damage) {
        opt.result = result;
        opt.note = null;
      } else if (category === 'attacks') {
        opt.note = { tone: 'good', icon: 'check', text: 'Roll damage on a hit, or choose Done on a miss.' };
      }
    }
    out.push({ ...opt, category });
  };
  for (const sp of castable(x.def, x.s)) add('spells', spellOpt(x, sp));
  if (x.mode !== 'explore') for (const at of x.def.attacks) add('attacks', attackOpt(x, at));
  if (x.mode === 'turn') for (const at of x.def.attacks) add('attacks', offhandOpt(x, at));
  for (const o of cannonOpts(x)) add('abilities', o);
  for (const r of x.def.resources) {
    if (!r.internal) for (const u of r.uses) add('abilities', useOpt(x, r, u));
  }
  add('abilities', flashOpt(x));
  if (x.mode === 'explore') for (const o of [...ammoOpts(x), ...tinkerOpts(x)]) add('abilities', o);
  return out;
}

/**
 * The cards worth showing first. In combat: whatever was just used, the best
 * action and the best bonus action (they don't compete), then more actions;
 * a second bonus option at most, reactions only to fill. Out of combat: by score.
 */
export function pickTop(opts: Opt[], n = 4, economy = true): Opt[] {
  const live = opts.filter(o => o.resolving || !o.off).sort(byScore);
  if (!economy) return live.slice(0, n);
  const out: Opt[] = [];
  const count = (e: Economy) => out.filter(o => o.economy === e).length;
  const add = (o: Opt | undefined) => { if (o && !out.includes(o) && out.length < n) out.push(o); };
  live.filter(o => o.resolving).forEach(add);
  add(live.find(o => o.economy === 'action'));
  add(live.find(o => o.economy === 'bonus'));
  for (const o of live) if (o.economy === 'action' || (o.economy === 'bonus' && count('bonus') < 2)) add(o);
  // Reactions happen on other creatures' turns: they never fill your own turn's list.
  live.filter(o => o.economy !== 'reaction').forEach(add);
  return out.sort(byScore);
}

/** Every card: usable ones by score, then the unavailable ones with their reasons. */
export function sortAll(opts: Opt[]): Opt[] {
  return [...opts].sort(byScore);
}

const byScore = (a: Opt, b: Opt) => Number(!!b.resolving) - Number(!!a.resolving) || b.score - a.score;

// ── Shared helpers ────────────────────────────────────────────────

/** Rerolls change only this card. A critical hit doubles the damage dice, never the modifier. */
function strikeButtons(game: Game, card: Resolving, name: string, hit: Pick<RollRequest, 'spec' | 'mode'> | null,
                       damage: string | null, allowCrit = true, damageLabel = name + ' · damage'): OptBtn[] {
  const key = card.key;
  const btns: OptBtn[] = [];
  if (hit) btns.push({
    label: card.hit ? 'Reroll attack' : 'To hit', x: d20TextFromSpec(hit.spec),
    run: () => game.roll({ label: name + ' · to hit', ...hit, card: { key, step: 'hit' } }),
  });
  if (damage) {
    const crit = !!hit && allowCrit;
    const miss = card.hit?.d20 === 1;
    const critical = crit && card.hit?.d20 === 20;
    const next = !miss && !card.damage;
    const deal = (double: boolean) => game.roll({
      label: damageLabel + (double ? ' (crit)' : ''), spec: damage, crit: double, card: { key, step: 'damage' },
    });
    btns.push({ label: card.damage ? 'Reroll damage' : 'Damage', x: damage, pri: next && !critical, run: () => deal(false) });
    if (crit) btns.push({
      label: card.damage ? 'Reroll crit' : 'Crit', pri: next && critical, title: 'Double the damage dice (' + damage + '), add the modifier once',
      run: () => deal(true),
    });
  }
  return btns;
}

const timeTag = (t: SpellDef['time'], secs?: number) => t === 'minute' ? formatDuration(secs ?? MINUTE) : useTimeTag(t);
const economyOf = (t: string): Economy => t === 'action' || t === 'bonus' || t === 'reaction' ? t : 'other';
const toneOf = (t: string): Opt['tone'] => t === 'reaction' ? 'react' : t === 'action' || t === 'bonus' ? 'acc' : 'plain';

function offNote(def: CharacterDef, s: CharacterState, p: Probe): OptNote {
  const also = p.blockers.length > 1 ? ` · Also: ${p.blockers.slice(1).join(' · ')}` : '';
  if (p.code === 'needs-focus' && !focusReady(def, s)) return { tone: 'warn', icon: 'warn', text: `No focus in hand: ${def.spellcasting.focusFrom?.includes('instrument') ? 'draw your instrument' : 'draw the wand or a tool set'}${also}` };
  if (p.code === 'needs-free-hand') return { tone: 'warn', icon: 'hand', text: `${p.error ?? 'Both hands are full'}${also}` };
  return { tone: 'warn', icon: 'warn', text: `${p.error ?? 'Not possible right now'}${also}` };
}

/** Spells, Cannon's shots and the like can undo your own concentration spell. */
function concConflict(def: CharacterDef, s: CharacterState, act: { push?: number; damaging: boolean }): OptNote | null {
  const text = concRisk(def, s, act);
  return text ? { tone: 'warn', icon: 'warn', text } : null;
}

/** Draw an item: into a free hand, else as a switch for what's held (one free interaction per turn). */
function drawAction(def: CharacterDef, s: CharacterState, itemId: string): Action | null {
  const item = handItem(def, s, itemId);
  if (!item) return null;
  const hand = item.hands === 2 ? (!s.hands.left && !s.hands.right ? 'right' : null) : !s.hands.right ? 'right' : !s.hands.left ? 'left' : null;
  if (hand) return { type: 'equip', hand, item: itemId, ...(item.donAction ? { via: 'action' as const } : {}) };
  if (item.donAction) return null;
  const strapped = (h: 'left' | 'right') => !!handItem(def, s, s.hands[h])?.donAction;
  const side = !strapped('right') ? 'right' : !strapped('left') ? 'left' : null;
  return side ? { type: 'equip', hand: side, item: itemId, swap: true } : null;
}


/** Offer an explicit, undoable shortcut out of combat. Never silently replace a focus. */
function toolButton(x: OptCtx): OptBtn {
  const { def, s, game } = x;
  if (x.mode === 'explore') {
    for (const item of def.handItems.filter(i => i.cannonTool && i.tool)) {
      const draw = drawAction(def, s, item.id);
      if (draw?.type !== 'equip' || !probe(def, s, draw).ok) continue;
      const replaced = handItem(def, s, s.hands[draw.hand]);
      return {
        label: (replaced ? 'Swap to ' : 'Equip ') + item.label.toLowerCase(), icon: 'hand', pri: true,
        title: replaced ? 'Replaces ' + replaced.label + ' in your ' + draw.hand + ' hand' : 'Draw into your ' + draw.hand + ' hand',
        run: () => game.act(draw),
      };
    }
  }
  return { label: 'Choose tools', icon: 'hand', run: () => game.go('satchel') };
}

// ── Spells ────────────────────────────────────────────────────────

function spellOpt(x: OptCtx, sp: SpellDef): Opt | null {
  const { def, s, mode, game } = x;
  const key = `spell:${sp.id}`;
  const resolving = x.resolving?.key === key ? x.resolving : null;
  const rollsAt = (slot: number): RollDef[] => sp.rolls?.(slot) ?? [];
  const sample = rollsAt(Math.max(1, sp.level));
  const heals = sp.targets === 'self-or-other' && sample.some(r => r.kind === 'heal');
  const damaging = sample.some(r => r.kind === 'damage');
  // Conditions you have that the spell can end (Lesser Restoration).
  const cures = s.conditions.filter(c => c.source !== 'dying' && !!sp.cures?.includes(c.id));
  const ritual = mode === 'explore' && !!sp.ritual && def.spellcasting.ritual;

  if (mode === 'turn' && (sp.time === 'reaction' || sp.time === 'minute')) return null;
  if (mode === 'react' && sp.time !== 'reaction') return null;
  if (mode === 'explore' && !heals && !ritual && !cures.length && sp.time !== 'minute') return null;

  const max = hpMax(def, s);
  const hurt = s.hp > 0 && s.hp <= max / 2;
  const slot = sp.level && !ritual ? resolving?.slot ?? lowestSlot(s, sp.level) : null;
  const target = sp.targets ? 'other' as const : undefined;
  const p = probe(def, s, { type: 'cast', spell: sp.name, ...(slot ? { slot } : {}), ...(ritual ? { ritual: true } : {}), ...(target ? { target } : {}) });
  const wand = firearmDie(def, s, sp);

  // Note: the first thing that matters, most urgent first.
  let note: OptNote | null = null;
  const conflict = concConflict(def, s, { push: sp.push, damaging });
  // Mid-resolution the probe reflects the state after the cast (e.g. the bonus-action spell rule), so say what's next instead.
  if (resolving) note = { tone: 'good', icon: 'check', text: heals ? 'Roll healing for ' + (resolving.target === 'self' ? 'yourself' : 'your ally') : sp.attack ? 'Roll damage on a hit, or choose Done on a miss.' : 'Cast. Resolve the effect below.' };
  else if (!p.ok) note = offNote(def, s, p);
  else if (sp.conc && s.conc) note = { tone: 'conc', icon: 'warn', text: s.conc.readied ? `Drops your readied ${s.conc.spell}` : `Ends ${s.conc.spell}: one concentration spell at a time` };
  else if (conflict) note = conflict;
  else if (cures.length) note = { tone: 'good', icon: 'check', text: `Can end your ${cures.map(c => conditionName(c.id).toLowerCase()).join(' or ')}` };
  else if (heals && hurt) note = { tone: 'good', icon: 'heart', text: `You’re at ${s.hp}/${max} HP` };
  else if (slot && slot > sp.level) note = { tone: 'info', icon: 'info', text: `No ${ordinal(sp.level)}-level slots left: uses a ${ordinal(slot)}` };
  else if (sp.firearm && def.arcaneFirearm) note = wand
    ? { tone: 'good', icon: 'check', text: `+${wand} through the wand on one damage roll` }
    : { tone: 'info', icon: 'info', text: `Wand not in hand: no +${def.arcaneFirearm.die}` };
  else if (mode === 'react' && sp.acBonus) note = { tone: 'good', icon: 'shield', text: `AC ${game.ac()} → ${game.ac() + sp.acBonus} against the attack that triggers it` };
  else if (sp.level === 0) note = { tone: 'good', icon: 'check', text: mode === 'explore' ? 'Cantrip: no slot' : 'No slot: free every turn' };
  else if (ritual) note = { tone: 'good', icon: 'clock', text: 'As a ritual: 10 minutes longer, no slot' };
  else if (sp.conc) note = { tone: 'conc', icon: 'clock', text: sp.duration };
  else if (heals) note = { tone: 'info', icon: 'heart', text: sp.range === 'Touch' ? 'Heals you or an ally you touch' : `Heals you or an ally within ${sp.range}` };
  else if (slot) note = { tone: 'info', icon: 'info', text: `${s.slots[slot - 1] - 1} ${ordinal(slot)}-level left after this` };

  let score = 0;
  if (sp.featured) score += 30;
  // In a fight a free cantrip is worth a look only if it does something to the fight; out of one, utility is the point.
  if (sp.level === 0) score += mode === 'explore' ? (sp.use === 'utility' ? 6 : 0) : sp.use === 'utility' ? -30 : 20;
  else if (slot) score -= 3 * slot;
  if (mode !== 'explore' && sp.level > 0 && sp.use === 'utility') score -= 12;
  if (sp.time === 'bonus') score += 4;
  if (heals) score += hurt ? 30 : mode === 'explore' && s.hp < max ? 15 : -12;
  if (cures.length) score += 25;
  if (sp.conc && s.conc) score -= 25;
  if (conflict) score -= 8;
  if (ritual) score += 12;
  if (sp.time === 'minute' && def.cannon && s.cannon && s.cannon.hp < cannonMax(def) && sample.some(r => r.cannon)) score += 25;
  if (mode === 'react' && sp.acBonus) score += 50;
  if (!p.ok && !resolving) score += OFF;

  const meta = [
    sp.level === 0 ? 'Cantrip' : ritual ? 'Ritual' : slot ? `${ordinal(slot)} slot · ${s.slots[slot - 1]} left` : 'No slots left',
    sp.range,
    ...(sp.conc ? ['concentration'] : []),
  ].join(' · ');

  const castWith = (t?: 'self' | 'other'): boolean => {
    const used = slot ?? 0;
    // Casting can remove an effect that applied to this first attack.
    const atk = rollsAt(used || Math.max(1, sp.level)).find(r => r.kind === 'attack');
    const hit = atk && sp.attack ? game.attackRoll(atk.spec, sp.range === 'Touch') : null;
    const ok = game.act({ type: 'cast', spell: sp.name, ...(used ? { slot: used } : {}), ...(ritual ? { ritual: true } : {}), ...(t ? { target: t } : {}) });
    if (!ok) return false;
    if (sp.rolls || (t === 'self' && cures.length)) x.resolve({ key, wand, slot: used || Math.max(1, sp.level), ...(t ? { target: t } : {}) });
    if (hit) game.roll({ label: sp.name + ' · to hit', ...hit, undoAction: 'cast', card: { key, step: 'hit' } });
    return true;
  };

  let btns: OptBtn[];
  if (resolving) btns = spellRolls(x, sp, resolving, cures.map(c => c.id));
  else if (!p.ok) btns = focusReady(def, s) && p.code !== 'needs-free-hand'
    ? [{ label: 'Open in Spellbook', icon: 'arrow', ghost: true, title: 'Read why, and cast it from the spellbook when it’s possible', run: () => game.openSpell(sp.name) }]
    : [{ label: 'Inventory & hands', icon: 'hand', run: () => game.go('satchel') }];
  else if (sp.rays) btns = [{ label: 'Open in Spellbook', icon: 'sparkle', pri: true, title: 'Opens the spellbook’s ray-by-ray resolver', run: () => game.openSpell(sp.name) }];
  else if (mode === 'react' && sp.acBonus) btns = [{ label: 'An attack hits me', icon: 'shield', pri: true, title: 'Opens the incoming-attack sheet (H)', run: () => game.open({ kind: 'attack' }) }];
  else if (sp.targets === 'self-or-other') {
    // The default target follows the note: you when you're the one hurt or have a condition it ends.
    const selfFirst = (heals && hurt) || cures.length > 0;
    const ally: OptBtn = { label: selfFirst ? 'On an ally' : 'Cast on an ally', ...(selfFirst ? {} : { icon: 'sparkle', pri: true }), run: () => castWith('other') };
    const me: OptBtn = { label: selfFirst ? 'Cast on me' : 'On me', ...(selfFirst ? { icon: heals ? 'heart' : 'sparkle', pri: true } : {}), run: () => castWith('self') };
    btns = selfFirst ? [me, ally] : [ally, me];
  }
  else {
    const atk = rollsAt(slot ?? Math.max(1, sp.level)).find(r => r.kind === 'attack');
    btns = [{
      label: ritual ? 'Cast as a ritual' : sp.attack && atk ? 'Cast · to hit' : 'Cast',
      ...(sp.attack && atk ? { x: d20TextFromSpec(game.attackRoll(atk.spec, sp.range === 'Touch').spec) } : {}),
      icon: sp.attack ? 'dice' : 'sparkle', pri: true,
      run: () => castWith(sp.targets === 'other' ? 'other' : undefined),
    }];
  }

  return {
    key, title: sp.name, tag: ritual ? '+10 min' : timeTag(sp.time, sp.castSeconds), tone: ritual ? 'plain' : toneOf(sp.time),
    meta, spec: sp.summary, note, btns, score, off: p.ok || resolving ? null : p.blockers.join(' · Also: '), economy: economyOf(sp.time), resolving: !!resolving,
  };
}

/** "1d20+7" → "d20+7" for the button label. */
const d20TextFromSpec = (spec: string) => spec.replace(/^1d20/, 'd20').replace(/-/g, '−');

function spellRolls(x: OptCtx, sp: SpellDef, r: Resolving, cures: Condition[]): OptBtn[] {
  const { def, s, game } = x;
  const rolls = sp.rolls?.(r.slot ?? Math.max(1, sp.level)) ?? [];
  const wand = r.wand;
  const atk = rolls.find(k => k.kind === 'attack');
  const dmg = rolls.find(k => k.kind === 'damage');
  const btns = strikeButtons(game, r, sp.name,
    atk ? game.attackRoll(atk.spec, sp.range === 'Touch') : null,
    dmg ? dmg.spec + (wand ? '+' + wand : '') : null, true, sp.name + ' · damage' + (wand ? ' + wand' : ''));
  for (const k of rolls) {
    if (k === atk || k === dmg || k.kind === 'damage') continue;
    if (k.kind === 'heal') {
      const self = r.target === 'self';
      const cannon = k.cannon && !!s.cannon;
      btns.push({
        label: self ? 'Heal me' : k.label, x: k.spec, pri: true, icon: 'heart',
        run: () => game.roll({ label: `${sp.name} · ${k.label.toLowerCase()}`, spec: k.spec,
          then: ({ total }) => {
            if (self) game.heal(total, sp.name);
            else if (cannon) game.act({ type: 'healCannon', amount: total });
            x.resolve(null);
          },
        }),
      });
    } else {
      const short = k.kind === 'check' ? 'Check' : k.kind === 'save' ? 'Save' : k.kind === 'temp' ? 'Temp HP' : k.kind === 'attack' ? 'To hit' : k.label;
      btns.push({ label: short, x: d20TextFromSpec(k.spec), title: k.label, run: () => game.roll({ label: `${sp.name} · ${k.label.toLowerCase()}`, spec: k.spec }) });
    }
  }
  if (r.target === 'self') for (const c of cures) {
    btns.push({ label: `End ${conditionName(c).toLowerCase()}`, pri: true, run: () => { if (game.act({ type: 'toggleCondition', condition: c })) x.resolve(null); } });
  }
  return btns;
}

// ── Attacks ───────────────────────────────────────────────────────

function attackOpt(x: OptCtx, at: AttackDef): Opt | null {
  const { def, s, mode, game } = x;
  const opportunity = mode === 'react';
  if (opportunity && !at.melee) return null;
  const key = `attack:${at.id}`;
  const resolving = x.resolving?.key === key;
  const inHand = !at.requires || holds(s, at.requires);
  if (opportunity && !inHand && !resolving) return null;
  // An unarmed strike for 0 damage (1 + a negative STR modifier) is a last resort, not an option to pitch.
  const zero = !!at.unarmed && damageSpec(def, at) === '0';
  if (zero && opportunity && !resolving && def.attacks.some(a => a !== at && a.melee && !a.unarmed && (!a.requires || holds(s, a.requires)))) return null;
  const p = probe(def, s, { type: 'attack', attack: at.id, ...(opportunity ? { opportunity: true } : {}) });
  const draw = !inHand && at.requires ? drawAction(def, s, at.requires) : null;
  const drawProbe = draw ? probe(def, s, draw) : null;
  // A free draw doesn't imply there is still an attack (or ammunition) left.
  const afterDraw = drawProbe?.ok ? probe(def, drawProbe.state, { type: 'attack', attack: at.id }) : null;
  const bonus = attackBonus(def, at);
  const dmg = damageSpec(def, at);
  const advice = rollAdvice(s, at.melee ? 'attack' : 'ranged-attack');
  // A thrown weapon (a dagger) can also be thrown: a ranged attack, and it leaves your hand.
  const throwable = !opportunity && inHand && (at.properties ?? []).includes('thrown');
  const throwAdvice = throwable ? rollAdvice(s, 'ranged-attack') : null;
  const throwP = throwable ? probe(def, s, { type: 'attack', attack: at.id, thrown: true }) : null;
  const more = s.combat?.attacks ?? 0;
  const ammo = at.ammo ? def.resources.find(r => r.id === at.ammo) : undefined;

  let note: OptNote;
  if (afterDraw && !afterDraw.ok) note = offNote(def, s, afterDraw);
  else if (!inHand) note = drawProbe?.ok
    ? { tone: 'warn', icon: 'hand', text: draw && draw.type === 'equip' && draw.swap
        ? `Not in hand: switch for ${handItem(def, s, s.hands[draw.hand])?.label ?? 'what you hold'} first (your free switch)`
        : `Not in hand: draw it first${def.houseRules.freeDrawStow ? ' (free draw)' : ' (object interaction)'}` }
    : { tone: 'warn', icon: 'hand', text: drawProbe?.error ?? 'Not in hand, and no hand is free' };
  else if (!p.ok) note = offNote(def, s, p);
  else if (zero) note = { tone: 'warn', icon: 'info', text: `No damage: 1 + STR modifier is 0${advice.disadvantage.length ? ` · disadvantage: ${advice.disadvantage.join(', ')}` : ''}` };
  else if (advice.disadvantage.length && !advice.advantage.length) note = { tone: 'warn', icon: 'warn', text: `Disadvantage: ${advice.disadvantage.join(', ')}` };
  else if (advice.advantage.length && !advice.disadvantage.length) note = { tone: 'good', icon: 'check', text: `Advantage: ${advice.advantage.join(', ')}` };
  else note = { tone: 'info', icon: 'info', text: at.note };

  let score = 10 + bonus - (at.unarmed ? 25 : 0) - (zero ? 20 : 0) - (inHand ? 0 : 15) + (opportunity ? 15 : 0);
  if (advice.disadvantage.length) score -= 6;
  const usable = inHand ? p.ok : !!afterDraw?.ok;
  if (!usable && !resolving) score += OFF;

  const attack = (thrown = false) => {
    if (!game.act({ type: 'attack', attack: at.id, ...(opportunity ? { opportunity: true } : {}), ...(thrown ? { thrown: true } : {}) })) return;
    x.resolve({ key, thrown });
    const a = thrown ? throwAdvice! : advice;
    game.roll({ label: at.name + (thrown ? ' · thrown, to hit' : ' · to hit'), spec: game.d20Spec(bonus, a),
      ...(game.rollMode() === 'normal' ? { mode: a.mode } : {}), undoAction: 'attack', card: { key, step: 'hit' } });
  };

  let btns: OptBtn[];
  if (resolving) {
    const melee = !!at.melee && !x.resolving?.thrown;
    btns = strikeButtons(game, x.resolving!, at.name, game.attackRoll(d20Text(bonus), melee), dmg, !at.unarmed);
    if (more > 0 && p.ok) btns.push({ label: 'Attack again (' + more + ' left)', icon: 'dice', run: () => attack() });
  }
  else if (!inHand) btns = drawProbe?.ok && draw
    ? [{ label: 'Draw', icon: 'hand', pri: true, run: () => { game.act(draw); } }]
    : [{ label: 'Inventory & hands', icon: 'hand', run: () => game.go('satchel') }];
  else btns = [
    { label: opportunity ? 'Opportunity attack' : more > 0 ? `Attack · ${more} left` : 'Attack · to hit', x: d20Text(bonus), icon: 'dice', pri: true, run: () => attack() },
    ...(throwable && throwP?.ok ? [{ label: 'Throw', title: `A ranged attack (${at.range}); it lands where it hits and you pick it up later`, ghost: true, run: () => attack(true) }] : []),
  ];

  return {
    key, title: at.name, tag: opportunity ? 'Reaction' : 'Action', tone: opportunity ? 'react' : 'acc',
    meta: [at.range, at.damageType, ...(ammo ? [`${s.resources[ammo.id] ?? 0} ${ammo.short} left`] : [])].join(' · '),
    spec: `${d20Text(bonus)} → ${dmg} ${at.damageType}`, note, btns, score,
    off: usable ? null : (inHand ? p.blockers.join(' · Also: ') : afterDraw?.error ?? drawProbe?.error ?? 'Not in hand'), economy: opportunity ? 'reaction' : 'action', resolving,
  };
}

/** Two-weapon fighting (PHB p.195): after attacking with a light melee weapon, a bonus-action attack with the other. */
function offhandOpt(x: OptCtx, at: AttackDef): Opt | null {
  const { def, s, game } = x;
  const c = s.combat;
  const key = `offhand:${at.id}`;
  const resolving = x.resolving?.key === key;
  if (!resolving && (!c?.lightAttack || !at.melee || !(at.properties ?? []).includes('light') || !at.requires || !holds(s, at.requires))) return null;
  const p = probe(def, s, { type: 'attack', attack: at.id, offhand: true });
  if (!resolving && !p.ok && p.code !== 'used:bonus') return null;
  const bonus = attackBonus(def, at);
  const dmg = damageSpec(def, at, false, true);
  const hit = game.attackRoll(d20Text(bonus), true);
  const name = at.name + ' · off hand';
  const run = () => {
    if (!game.act({ type: 'attack', attack: at.id, offhand: true })) return;
    x.resolve({ key });
    game.roll({ label: name + ', to hit', ...hit, undoAction: 'attack', card: { key, step: 'hit' } });
  };
  const btns: OptBtn[] = resolving
    ? strikeButtons(game, x.resolving!, name, hit, dmg)
    : [{ label: 'Off-hand attack', x: hit.spec, icon: 'dice', pri: true, run }];
  return {
    key, title: `${at.name}, off hand`, tag: 'Bonus action', tone: 'acc', meta: `${at.range} · ${at.damageType} · two-weapon fighting`,
    spec: `${d20Text(bonus)} → ${dmg} ${at.damageType}`, note: { tone: 'info', icon: 'info', text: 'No ability modifier on the damage unless it’s negative' },
    btns, score: 24 + (p.ok || resolving ? 0 : OFF), off: p.ok || resolving ? null : p.error, economy: 'bonus', resolving,
  };
}

// ── Eldritch Cannon ───────────────────────────────────────────────

function cannonOpts(x: OptCtx): Opt[] {
  const { def, s, mode, game } = x;
  const cd = def.cannon;
  if (!cd || mode === 'react') return [];
  const max = cannonMax(def);

  if (!s.cannon) {
    const free = (s.resources[cd.freeResource] ?? 0) > 0;
    const p = probe(def, s, { type: 'buildCannon', form: cd.forms[0].id });
    const tools = cannonToolsReady(def, s);
    const shortcut = mode === 'explore' && !tools;
    const note: OptNote = !tools ? { tone: 'warn', icon: 'hand', text: 'Needs smith’s or woodcarver’s tools in hand' }
      : !p.ok ? offNote(def, s, p)
      : free ? { tone: 'good', icon: 'check', text: 'The free build is still available' }
      : { tone: 'info', icon: 'info', text: 'Costs your lowest spell slot' };
    return [{
      key: 'cannon:build', title: `Build ${cd.name}`, tag: 'Action', tone: 'acc',
      meta: `${free ? 'Free build left' : 'Costs a spell slot'} · lasts ${formatDuration(cd.durationSec)}`,
      spec: `AC ${cd.ac} · ${max} HP · ${cd.forms.map(f => f.name).join(' / ')}`,
      // Out of combat the card stays up without tools: it is the shortcut to the workshop.
      note, score: (mode === 'explore' ? 40 : free ? 35 : 15) + (p.ok ? 0 : shortcut ? -10 : OFF),
      off: p.ok || shortcut ? null : p.error, economy: 'action',
      btns: [
        ...(!tools ? [toolButton(x)] : []),
        { label: 'Workshop', icon: 'cog', pri: tools, run: () => game.go('companion') },
      ],
    }];
  }

  const c = s.cannon;
  const form = cd.forms.find(f => f.id === c.form) ?? cd.forms[0];
  const meta = `${c.hp}/${max} HP · ${left(c.endsAt, s.clock.now)} left · ${c.size === 'tiny' ? 'tiny, in hand' : c.inRange ? `within ${cd.rangeFt} ft` : 'out of range'}`;
  const workshop: OptBtn = { label: 'Workshop', ghost: true, run: () => game.go('companion') };

  if (mode === 'explore') {
    return [{
      key: 'cannon:status', title: `${cd.name} · ${form.name}`, tag: 'On the field', tone: 'plain', meta, spec: form.summary,
      note: { tone: 'info', icon: 'clock', text: `Vanishes in ${left(c.endsAt, s.clock.now)}` },
      score: 26, off: null, economy: 'other', btns: [{ label: 'Workshop', icon: 'cog', pri: true, run: () => game.go('companion') }],
    }];
  }

  const key = 'cannon:activate';
  const resolving = x.resolving?.key === key;
  const protector = form.id === 'protector';
  const p = probe(def, s, { type: 'activateCannon', ...(protector ? { protect: { amount: 1, self: false } } : {}) });
  const conflict = concConflict(def, s, { push: form.push, damaging: form.rolls.some(r => r.kind === 'damage') });
  const note: OptNote = resolving ? { tone: 'good', icon: 'check', text: form.rolls.some(r => r.kind === 'attack') ? 'Roll damage on a hit, or choose Done on a miss.' : 'Roll damage, then choose Done.' }
    : !c.inRange ? { tone: 'warn', icon: 'warn', text: `Out of range: get within ${cd.rangeFt} ft to activate it` }
    : !p.ok ? offNote(def, s, p)
    : conflict ? conflict
    : { tone: 'good', icon: 'check', text: c.legs ? `Bonus action · it can also move ${cd.moveFt} ft` : 'Bonus action · built without legs, it stays put' };

  const activate = (move: boolean) => {
    if (!game.act({ type: 'activateCannon', ...(move ? { move: true } : {}) })) return;
    x.resolve({ key });
    const atk = form.rolls.find(r => r.kind === 'attack');
    if (atk) game.roll({ label: cd.name + ' · ' + atk.label.toLowerCase(), ...game.attackRoll(atk.spec), undoAction: 'activation', card: { key, step: 'hit' } });
  };
  const protect = (self: boolean) => {
    // Check before rolling: the roll would be wasted if the bonus action is gone.
    const chk = probe(def, game.state(), { type: 'activateCannon', protect: { amount: 1, self } });
    if (!chk.ok) { game.toast(chk.error ?? 'Not possible right now.', 'bad'); return; }
    const temp = form.rolls.find(r => r.kind === 'temp') ?? form.rolls[0];
    // Roll first: the activation needs the amount of temporary HP.
    game.roll({ label: `${cd.name} · ${temp.label.toLowerCase()}`, spec: temp.spec,
      then: ({ total }) => { game.act({ type: 'activateCannon', protect: { amount: Math.max(1, total), self } }); },
    });
  };

  let btns: OptBtn[];
  if (resolving) {
    const atk = form.rolls.find(r => r.kind === 'attack');
    const dmg = form.rolls.find(r => r.kind === 'damage');
    btns = strikeButtons(game, x.resolving!, form.name, atk ? game.attackRoll(atk.spec) : null, dmg?.spec ?? null);
  }
  else if (!c.inRange) btns = [{ label: `I’m within ${cd.rangeFt} ft`, pri: true, run: () => { game.act({ type: 'cannonRange', inRange: true }); } }, workshop];
  else if (protector) btns = [
    { label: 'Activate', icon: 'cog', pri: true, title: 'You’re within 10 ft of it: you gain the temporary HP too', run: () => protect(true) },
    { label: 'Allies only', title: 'You’re more than 10 ft away', run: () => protect(false) },
  ];
  else btns = [
    { label: 'Activate', icon: 'cog', pri: true, run: () => activate(false) },
    ...(c.legs ? [{ label: `+ move ${cd.moveFt} ft`, run: () => activate(true) }] : []),
    workshop,
  ];

  return [{
    key, title: `${cd.name}: ${form.name}`, tag: 'Bonus action', tone: 'acc', meta, spec: form.summary, note, btns,
    score: 45 - (conflict ? 8 : 0) + (p.ok || !c.inRange ? 0 : OFF), off: p.ok || !c.inRange ? null : p.error, economy: 'bonus', resolving,
  }];
}

// ── Class resources (Bardic Inspiration, Mantle, potions…) ────────

function useOpt(x: OptCtx, r: ResourceDef, u: ResourceUseDef): Opt | null {
  const { def, s, mode, game } = x;
  // The Stabilise chip covers the healer's kit in combat (it uses the kit through the engine's Stabilise action).
  if (mode !== 'explore' && r.stabilizes) return null;
  if (mode === 'turn' && (u.time === 'minute' || u.time === 'reaction')) return null;
  if (mode === 'react' && u.time !== 'reaction') return null;
  const key = `use:${r.id}:${u.id}`;
  const resolving = x.resolving?.key === key ? x.resolving : null;
  const leftN = s.resources[r.id] ?? 0;
  const mantle = !!def.mantle && def.mantle.resource === r.id && u.id === 'mantle';
  const p = probe(def, s, { type: 'useResource', resource: r.id, use: u.id, ...(u.effect?.target ? { target: 'ally' } : {}) });
  const max = hpMax(def, s);
  const healing = !!u.roll && !!u.heals;

  const holders = u.effect ? s.effects.filter(e => e.name === u.effect!.name || holderOf(e.name, u.effect!.name)) : [];
  let note: OptNote;
  if (!p.ok) note = leftN < 1 ? { tone: 'warn', icon: 'warn', text: `None left · back on a ${rechargeText(r)}` } : offNote(def, s, p);
  else if (holders.length) {
    const h = holders[0];
    const who = holderOf(h.name, u.effect!.name);
    note = { tone: 'good', icon: 'clock', text: `${who ? `${who} holds one` : 'Running'}${h.endsAt !== null ? ` · ${left(h.endsAt, s.clock.now)} left` : ''}${holders.length > 1 ? ` · +${holders.length - 1} more` : ''}` };
  } else if (mantle && s.temp > 0 && s.tempSource === 'Mantle of Inspiration') note = { tone: 'good', icon: 'heart', text: `You still have ${s.temp} temp HP from it` };
  else if (healing && s.hp > 0 && s.hp <= max / 2) note = { tone: 'good', icon: 'heart', text: `You’re at ${s.hp}/${max} HP` };
  else if (u.time === 'minute') note = { tone: 'info', icon: 'info', text: 'Tell the DM who is watching first' };
  else note = { tone: 'info', icon: 'info', text: r.recharge === 'never' ? `${leftN} left` : `Comes back on a ${rechargeText(r)}` };

  let score = u.time === 'bonus' ? 38 : u.time === 'minute' ? 30 : u.time === 'reaction' ? 25 : 18;
  if (mantle) score -= 6;
  if (healing) score += s.hp <= max / 3 ? 30 : -14;
  if (!p.ok && !resolving) score += OFF;

  const use = (io: OptInput) => {
    const target = io.text.trim();
    const ok = game.act({ type: 'useResource', resource: r.id, use: u.id, ...(target ? { target } : u.effect?.target ? { target: 'an ally' } : {}), ...(mantle && io.flag ? { includeSelf: true } : {}) });
    if (ok && u.roll) {
      x.resolve({ key });
      rollUse(true);
    }
  };

  const rollUse = (first: boolean) => {
    if (u.roll) game.roll({ label: u.label, spec: u.roll, ...(first ? { undoAction: 'use' as const } : {}),
      then: r => x.resolve({ key, total: r.total }) });
  };
  const btns: OptBtn[] = resolving
    ? [
      ...(u.roll && resolving.total === undefined ? [{ label: 'Roll', x: u.roll, pri: true, run: () => rollUse(false) }] : []),
      ...(healing && resolving.total !== undefined ? [{ label: `Heal me ${resolving.total}`, icon: 'heart', pri: true, run: () => { if (game.heal(resolving.total!, r.name)) x.resolve(null); } }] : []),
    ]
    : [{ label: u.id === r.uses[0]?.id ? u.label : 'Use', icon: r.id === 'inspiration' ? 'music' : u.roll ? 'dice' : 'sparkle', pri: true, ...(u.roll ? { x: u.roll } : {}), run: use }];

  return {
    // The first use carries the resource's name (Bardic Inspiration); others their own (Mantle of Inspiration).
    key, title: u.id === r.uses[0]?.id ? r.name : u.label,
    tag: useTimeTag(u.time, u.seconds), tone: toneOf(u.time),
    meta: `${leftN} of ${r.max}${r.die ? ` · ${r.die}` : ''} · ${rechargeText(r)}${u.seconds && !x.s.combat ? ` · takes ${formatDuration(u.seconds)}` : ''}`,
    spec: stripTiming(u.note), note, btns, score, off: p.ok ? null : p.error, economy: economyOf(u.time), resolving: !!resolving,
    ...(u.effect?.target && !resolving ? { field: { placeholder: 'Who?', label: `Who gets ${u.effect.name}?` } } : {}),
    ...(mantle && !resolving ? { flag: `Me too (+${def.mantle!.temp})` } : {}),
  };
}

// ── Flash of Genius ───────────────────────────────────────────────

function flashOpt(x: OptCtx): Opt | null {
  const { def, s, mode, game } = x;
  const f = def.flashOfGenius;
  if (!f) return null;
  const r = def.resources.find(z => z.id === f.resource);
  const leftN = s.resources[f.resource] ?? 0;
  const p = probe(def, s, { type: 'flashOfGenius', target: 'a roll' });
  return {
    key: 'flash', title: 'Flash of Genius', tag: 'Reaction', tone: 'react',
    meta: `${leftN} of ${r?.max ?? leftN} · ${r ? rechargeText(r) : 'long rest'} · ${f.rangeFt} ft`,
    spec: `+${f.bonus} to a check or save · you or a creature you can see`,
    note: p.ok ? { tone: 'info', icon: 'info', text: 'Checks and saves only, not attack rolls' } : offNote(def, s, p),
    score: (mode === 'react' ? 30 : mode === 'explore' ? 28 : 4) + (p.ok ? 0 : OFF), off: p.ok ? null : p.error, economy: 'reaction',
    field: { placeholder: 'Whose roll?', label: 'Whose check or save?' },
    btns: [{ label: `Add +${f.bonus}`, icon: 'bolt', pri: true, run: io => { game.act({ type: 'flashOfGenius', target: io.text.trim() || 'an ally’s roll' }); } }],
  };
}

// ── Out of combat extras ──────────────────────────────────────────

function ammoOpts(x: OptCtx): Opt[] {
  const { def, s, game } = x;
  return def.resources.filter(r => r.ammo && (s.ammoFired[r.id] ?? 0) > 0).map(r => {
    const p = probe(def, s, { type: 'recoverAmmo', resource: r.id });
    const back = (p.state.resources[r.id] ?? 0) - (s.resources[r.id] ?? 0);
    return {
      key: `ammo:${r.id}`, title: `Recover ${r.short}`, tag: '1 min', tone: 'plain' as const,
      meta: `${s.ammoFired[r.id]} fired · ${s.resources[r.id] ?? 0} left`,
      spec: p.ok ? `A minute of searching finds ${back}` : p.error ?? '',
      note: { tone: 'info' as const, icon: 'info', text: 'Search before you move on' },
      score: 45 + (p.ok ? 0 : OFF), off: p.ok ? null : p.error, economy: 'other' as const,
      btns: [{ label: 'Search 1 minute', icon: 'search', pri: true, run: () => { game.act({ type: 'recoverAmmo', resource: r.id }); } }],
    };
  });
}

function tinkerOpts(x: OptCtx): Opt[] {
  const { def, s, game } = x;
  const t = def.magicalTinkering;
  if (!t) return [];
  const p = probe(def, s, { type: 'tinker', text: 'a Tiny object' });
  const tools = toolsReady(def, s);
  return [{
    key: 'tinker', title: 'Magical Tinkering', tag: 'Action', tone: 'acc',
    meta: `${s.tinkered.length} of ${t.max} objects · until you end it`,
    spec: 'light, a 6-second message, a smell or sound, or a picture',
    note: !tools ? { tone: 'warn', icon: 'hand', text: 'Needs thieves’ or artisan’s tools in hand' }
      : s.tinkered.length >= t.max ? { tone: 'info', icon: 'info', text: `The oldest ends: ${s.tinkered[0].text}` }
      : { tone: 'info', icon: 'info', text: 'One Tiny nonmagical object you touch' },
    score: 18 + (p.ok || !tools ? 0 : OFF), off: p.ok || !tools ? null : p.error, economy: 'action',
    ...(tools ? { field: { placeholder: 'Object: property', label: 'Tiny object and its property' } } : {}),
    btns: tools
      ? [{ label: 'Tinker', icon: 'wand', pri: true, run: io => { const text = io.text.trim(); if (!text) { game.toast('Describe the Tiny object and its property first.', 'bad'); return; } game.act({ type: 'tinker', text }); } }]
      : [toolButton(x)],
  }];
}

/** Short hint for a token: what the best option of that kind is. */
export function bestTitle(opts: Opt[], economy: Economy): string | null {
  return opts.filter(o => !o.off && o.economy === economy).sort(byScore)[0]?.title ?? null;
}

/** "Shield · Flash of Genius · Opportunity attack" for the reaction token. */
export function reactionSummary(opts: Opt[]): string {
  const names = [...new Set(opts.filter(o => !o.off && o.economy === 'reaction').sort(byScore).map(o => o.key.startsWith('attack:') ? 'Opportunity attack' : o.title))];
  return names.join(' · ');
}
