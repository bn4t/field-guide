import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { CONDITIONS } from '../../../engine/core';
import { cannonMax } from '../../../engine/derive';
import { EffectTag } from '../../../engine/state';
import { Game } from '../../game/game';
import { Icon } from '../../ui/ui';
import { conditionEnds, left, modsText } from './format';

interface FxRow {
  key: string;
  icon: string;
  color: string;
  name: string;
  detail: string;
  /** Share of the duration still left, 0–100; null = no known length. */
  pct: number | null;
  left: string;
  end?: { label: string; run: () => void };
}

const ICON: Record<EffectTag, string> = {
  shield: 'shield', dodge: 'shield', help: 'hand', 'inspiration-given': 'music', performance: 'music', spell: 'sparkle', custom: 'clock',
};

/** Active effects with countdown bars (`.fx`): effects, concentration, cannon, timed conditions, temp HP. */
@Component({
  selector: '[fg-play-fx]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    @if (rows().length) {
      <div class="fx">
        @for (r of rows().slice(0, expanded() ? undefined : limit()); track r.key) {
          <div>
            <span class="fx-ic" [style.color]="r.color"><fg-icon [name]="r.icon" s /></span>
            <span class="fx-n" [title]="r.name + (r.detail ? ' · ' + r.detail : '')"><b>{{ r.name }}</b>@if (r.detail) { · {{ r.detail }}}</span>
            <span class="fx-t">@if (r.pct === null) {<i class="open"></i>} @else {<i [style.width.%]="r.pct" [style.background]="r.color"></i>}</span>
            <span class="num">{{ r.left }}</span>
            @if (r.end; as e) { <button class="ib fx-x" type="button" [title]="e.label" [attr.aria-label]="e.label" (click)="e.run()"><fg-icon name="x" s /></button> }
            @else { <span></span> }
          </div>
        }
        @if (rows().length > limit()) { <button class="link fx-more" type="button" [attr.aria-expanded]="expanded()" (click)="expanded.set(!expanded())">{{ expanded() ? 'Show less' : (rows().length - limit()) + ' more…' }}</button> }
      </div>
    } @else {
      <div class="empty fx-empty">{{ empty() }}</div>
    }
  `,
})
export class EffectsList {
  protected readonly game = inject(Game);
  readonly limit = input(6);
  protected readonly expanded = signal(false);
  readonly empty = input('Nothing running. Spells, inspiration and timed conditions show here with their timers.');

  protected readonly rows = computed<FxRow[]>(() => {
    const g = this.game;
    const s = g.state();
    const def = g.def();
    const now = s.clock.now;
    const pct = (start: number, end: number) => end > start ? Math.max(0, Math.min(100, ((end - now) / (end - start)) * 100)) : 100;
    const out: FxRow[] = [];
    if (s.conc) {
      const c = s.conc;
      out.push({
        key: 'conc', icon: 'sparkle', color: 'var(--a-conc)', name: c.spell,
        detail: c.readied ? 'readied, held with concentration' : `concentration${c.target === 'self' ? ' · on you' : c.target === 'other' ? ' · on an ally' : ''}`,
        pct: c.endsAt === null ? null : pct(c.startedAt, c.endsAt), left: c.endsAt === null ? 'until it ends' : left(c.endsAt, now),
        end: { label: `End ${c.spell}`, run: () => g.act({ type: 'dropConcentration' }) },
      });
    }
    for (const e of s.effects) {
      out.push({
        key: e.id, icon: ICON[e.tag], color: e.tag === 'shield' || e.tag === 'dodge' ? 'var(--a-react)' : e.tag === 'spell' ? 'var(--a-conc)' : 'var(--a-brass)',
        name: e.name,
        detail: [e.ac ? `+${e.ac} AC` : '', modsText(e.mods), e.until === 'start-of-turn' ? 'until your next turn' : e.until === 'end-of-turn' ? 'until the end of your turn' : '', e.note ?? ''].filter(Boolean).join(' · '),
        pct: e.endsAt === null ? null : pct(e.startedAt, e.endsAt), left: e.endsAt === null ? 'until removed' : left(e.endsAt, now),
        end: { label: `Remove ${e.name}`, run: () => g.act({ type: 'removeEffect', id: e.id }) },
      });
    }
    if (s.cannon && def.cannon) {
      const c = s.cannon;
      const form = def.cannon.forms.find(f => f.id === c.form)?.name ?? c.form;
      out.push({
        key: 'cannon', icon: 'cog', color: 'var(--a-brass)', name: def.cannon.name, detail: `${form} · ${c.hp}/${cannonMax(def)} HP${c.temp ? ` +${c.temp}` : ''}`,
        pct: pct(c.createdAt, c.endsAt), left: left(c.endsAt, now),
      });
    }
    for (const c of s.conditions) {
      if (c.endsAt === null && !c.until && !c.save) continue;
      const ends = conditionEnds(c);
      out.push({
        key: `cond:${c.id}`, icon: 'warn', color: 'var(--a-react)', name: CONDITIONS.find(x => x.id === c.id)?.name ?? c.id,
        detail: [c.source?.startsWith('spell:') ? c.source.slice(6) : c.source ?? 'condition', ends].filter(Boolean).join(' · '), pct: null,
        left: c.endsAt !== null ? left(c.endsAt, now) : c.until ? `${c.until.boundary} of turn` : 'until saved',
        ...(c.source?.startsWith('spell:') ? {} : { end: { label: 'End the condition', run: () => g.act({ type: 'toggleCondition', condition: c.id }) } }),
      });
    }
    if (s.temp > 0) out.push({ key: 'temp', icon: 'heart', color: 'var(--a-hp)', name: `${s.temp} temporary HP`, detail: s.tempSource ? `from ${s.tempSource}` : 'absorbs damage first', pct: null, left: 'until lost' });
    if (s.hp <= 0 && s.death.stable && s.death.wakesAt !== null) out.push({ key: 'wake', icon: 'clock', color: 'var(--a-hp)', name: 'Wakes with 1 HP', detail: 'stable', pct: null, left: left(s.death.wakesAt, now) });
    return out;
  });
}
