import { Injectable, computed, inject, linkedSignal } from '@angular/core';
import { Ability } from '../../engine/core';
import { Numbers, RollContext, rollAdvice } from '../../engine/derive';
import { RollMode, RollResult } from '../../engine/dice';
import { Game } from './game';

type Kind = 'check' | 'save';
type Rank = 'exp' | 'prof' | 'half' | '';

export interface Check {
  key: string;
  /** Shown on the button. */
  name: string;
  /** Shown in the last-roll panel and the tray. */
  label: string;
  kind: Kind;
  ability: Ability;
  bonus: number;
  rank: Rank;
  title?: string;
  init?: boolean;
}

interface Shown {
  id: number;
  check: Check;
  roll: number;
  d20: number | null;
  faces: number[];
  mode: RollMode;
  detail: string;
  /** More than the d20 was rolled (Bless): show the full detail. */
  extra: boolean;
  adds: { label: string; value: number }[];
}

export function skillCheck(s: Numbers['skills'][number], half: number): Check {
  return {
    key: 'skill:' + s.name, name: s.name, label: s.name, kind: 'check', ability: s.ability, bonus: s.bonus,
    rank: s.rank === 2 ? 'exp' : s.rank === 1 ? 'prof' : half ? 'half' : '',
    title: s.rank === 2 ? 'Expertise' : s.rank === 1 ? 'Proficient' : half ? 'Jack of All Trades +' + half : s.name,
  };
}

/** An in-progress check belongs to this board, even if the player opens another screen. */
@Injectable({ providedIn: 'root' })
export class CheckRolls {
  private readonly game = inject(Game);
  private readonly def = this.game.def;
  private seq = 1;
  // A lookup or note can interrupt a check. A later turn or time skip shouldn't offer to spend Flash on it.
  private readonly scene = computed(() => {
    const combat = this.game.combat();
    return [this.game.boardRevision(), this.game.now(), combat?.round, combat?.turn].join('/');
  });
  readonly cur = linkedSignal<string, Shown | null>({ source: this.scene, computation: () => null });
  readonly hist = linkedSignal<number, { id: number; label: string; total: number }[]>({ source: this.game.boardRevision, computation: () => [] });
  readonly flashed = computed(() => this.cur()?.id === this.game.flashCheck());
  readonly canUndoFlash = computed(() => this.flashed() && this.game.undoLabel() === 'Flash of Genius on ' + this.cur()?.check.label);

  // Only ongoing effects contribute to a passive. Tray advantage is for a single active roll.
  readonly advice = computed(() => rollAdvice(this.game.state(), 'check'));
  readonly passiveAdjustment = computed(() => {
    const { mode, bonuses } = this.advice();
    const flat = bonuses.reduce((n, b) => n + (/^[+-]?\d+$/.test(b.add) ? Number(b.add) : 0), 0);
    return flat + (mode === 'advantage' ? 5 : mode === 'disadvantage' ? -5 : 0);
  });

  readonly flash = computed(() => {
    const def = this.def();
    const f = def.flashOfGenius;
    if (!f) return null;
    const t = this.game.turn();
    return {
      bonus: f.bonus, range: f.rangeFt,
      left: this.game.state().resources[f.resource] ?? 0,
      reaction: !this.game.incapacitated() && (t ? t.reaction : true),
    };
  });

  readonly total = computed(() => {
    const c = this.cur();
    if (!c) return 0;
    return c.roll + (this.flashed() ? this.def().flashOfGenius?.bonus ?? 0 : 0) + c.adds.reduce((n, a) => n + a.value, 0);
  });

  readonly breakdown = computed(() => {
    const c = this.cur();
    if (!c) return '';
    const b = c.check.bonus;
    const die = c.d20 !== null && !c.extra
      ? `d20 ${c.mode !== 'normal' && c.faces.length > 1 ? `${c.faces.join('/')}→${c.d20}` : c.d20} ${b < 0 ? '−' : '+'} ${Math.abs(b)}`
      : c.detail;
    const parts = [die];
    if (this.flashed()) parts.push(`+ ${this.def().flashOfGenius?.bonus ?? 0} Flash`);
    for (const a of c.adds) parts.push(`${a.value < 0 ? '−' : '+'} ${Math.abs(a.value)}${a.label ? ` ${a.label}` : ''}`);
    return parts.join(' ');
  });

  roll(check: Check, mode?: RollMode, replace = false, ctx: RollContext = {}, label = check.label): void {
    // Advantage or disadvantage from your own state applies when the tray is on Normal; effect dice (Bless) are added.
    const adv = rollAdvice(this.game.state(), check.init ? 'initiative' : check.kind, check.ability, ctx);
    const auto = !mode && this.game.rollMode() === 'normal' && adv.mode !== 'normal' && (check.kind === 'check' || !adv.autoFail.length) ? adv.mode : undefined;
    this.game.roll({
      label, spec: this.game.d20Spec(check.bonus, adv), ...(mode ?? auto ? { mode: mode ?? auto } : {}),
      then: r => this.show(check, r, replace),
    });
  }

  private show(check: Check, r: RollResult, replace: boolean): void {
    const prev = this.cur();
    if (prev && !replace) this.hist.update(h => [{ id: prev.id, label: prev.check.label, total: this.total() }, ...h].slice(0, 5));
    const d20 = r.dice.find(d => d.sides === 20);
    this.cur.set({
      id: this.seq++, check, roll: r.total, d20: r.d20, faces: d20?.rolls ?? [], mode: r.mode, detail: r.detail, extra: r.dice.length > 1,
      adds: [],
    });
  }

  applyFlash(): void {
    const c = this.cur();
    if (!c || this.flashed()) return;
    const label = `Flash of Genius on ${c.check.label}`;
    if (this.game.act({ type: 'flashOfGenius', target: `${this.def().short}’s ${c.check.label}` }, { label })) {
      this.game.flashCheck.set(c.id);
    }
  }

  undoFlash(): void {
    if (!this.canUndoFlash()) return;
    this.game.undo();
  }

  addDie(sides: number): void {
    const c = this.cur();
    if (!c) return;
    this.game.roll({
      label: `${c.check.label} · ally’s d${sides}`, spec: `1d${sides}`, mode: 'normal',
      then: r => this.cur.update(x => (x && x.id === c.id ? { ...x, adds: [...x.adds, { label: `d${sides}`, value: r.total }] } : x)),
    });
  }

  clear(): void { this.cur.set(null); }
}
