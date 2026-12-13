import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { formatRemaining } from '../../../engine/core';
import { ResourceDef, ResourceUseDef } from '../../../engine/defs';
import { Action } from '../../../engine/engine';
import { Game } from '../../game/game';
import { Icon, Pips } from '../../ui/ui';
import { intVal, refusal, timeLabel, val } from './util';

interface Card { r: ResourceDef; u: ResourceUseDef; key: string; target: boolean; mantle: boolean }

/** Class features with uses (Bard: Bardic Inspiration, Mantle, Enthralling Performance), timers, Song of Rest and tips. */
@Component({
  selector: 'fg-performances',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Pips],
  host: { style: 'display: contents' },
  template: `
    <div class="hd">
      <h2>Bard abilities</h2>
      <p>{{ def().subclass }} · {{ def().className }} {{ def().level }}</p>
    </div>

    @if (cards().length) {
      <div class="sl">{{ def().className }} tools<span>bonus actions first</span></div>
      <div class="opts">
        @for (c of cards(); track c.key; let first = $first) {
          <article class="opt pf-card" [class.top]="first">
            <div class="opt-h"><b>{{ c.u.label }}</b><span class="tag" [class.acc]="c.u.time === 'bonus'">{{ timeLabel(c.u.time, c.u.seconds) }}</span></div>
            <span class="meta pf-meta"><fg-pips [max]="c.r.max" [on]="left(c.r)" [dia]="true" [sm]="true" />{{ left(c.r) }} of {{ c.r.max }}{{ c.r.die ? ' · ' + c.r.die : '' }} · {{ recharge(c.r) }}</span>
            <p class="pf-note">{{ c.u.note }}</p>
            <form class="pf-form" (submit)="$event.preventDefault(); use(c)">
              @if (c.target) {
                <input class="inp" type="text" maxlength="60" list="fg-party" placeholder="Ally’s name" [attr.aria-label]="c.u.label + ': who gets it'" [value]="targets()[c.key] ?? ''" (input)="setTarget(c.key, val($event))">
              }
              @if (c.mantle && def().mantle; as m) {
                <button class="otgl" type="button" [attr.aria-pressed]="mantleSelf()" [title]="'You take ' + m.temp + ' temporary HP too'" (click)="mantleSelf.set(!mantleSelf())"><i><fg-icon name="check" s /></i>Include me (+{{ m.temp }} temp HP)</button>
              }
              <button class="btn" type="submit" [class.pri]="first" [disabled]="left(c.r) < 1 || !!why(c)" [title]="why(c) ?? ''"><fg-icon [name]="c.u.time === 'minute' ? 'clock' : 'music'" s />{{ verb(c) }}</button>
            </form>
            @if (left(c.r) > 0 && why(c); as w) { <span class="note warn"><fg-icon name="warn" s />{{ w }}</span> }
          </article>
        }
      </div>
    }

    <div class="sl">Active effects<span>counting down in game time</span></div>
    @if (effects().length) {
      <div class="fx pf-fx">
        @for (e of effects(); track e.id) {
          <div>
            <span class="fx-ic" [style.color]="e.tag === 'inspiration-given' ? 'var(--a-brass)' : 'var(--a-conc)'"><fg-icon [name]="e.tag === 'inspiration-given' ? 'music' : 'sparkle'" s /></span>
            <span><b>{{ e.name }}</b></span>
            <span class="fx-t"><i [style.width.%]="e.pct"></i></span>
            @if (game.edit() && e.endsAt !== null) {
              <span class="num"><input class="edit-num" type="number" min="1" [value]="e.mins" [attr.aria-label]="e.name + ': minutes left'" (change)="editLeft(e.id, $event)"> min</span>
            } @else {
              <span class="num">{{ e.left }}</span>
            }
            <button class="btn ghost" type="button" [title]="e.tag === 'inspiration-given' ? 'The ally used the die, or it was lost' : 'End it now'" (click)="game.act({ type: 'removeEffect', id: e.id })">{{ e.tag === 'inspiration-given' ? 'Used' : 'End' }}</button>
          </div>
        }
      </div>
    } @else {
      <div class="empty">Nothing handed out right now. Given inspiration and charmed audiences show here with their time left.</div>
    }
    @if (s().temp > 0 && s().tempSource) {
      <p class="hint">You have {{ s().temp }} temporary HP from {{ s().tempSource }}.</p>
    }

    <div class="grid2">
      @if (def().songOfRest; as die) {
        <section class="panel" aria-label="Song of Rest">
          <h3><fg-icon name="moon" s />Song of Rest<span class="r"><span class="tag">{{ die }}</span></span></h3>
          <p>Perform during a short rest: you and friendly creatures who hear it and spend at least one Hit Die regain an extra {{ die }} HP when the rest ends. The short rest dialog applies it to you.</p>
          <div class="row-btns"><button class="btn" type="button" [disabled]="!!game.combat()" [title]="game.combat() ? 'You can’t rest during combat' : ''" (click)="game.open({ kind: 'rest', rest: 'short' })"><fg-icon name="moon" s />Short rest…</button></div>
        </section>
      }
      @for (t of def().tips; track t.title) {
        <section class="panel"><h3>{{ t.title }}</h3><p>{{ t.body }}</p></section>
      }
    </div>
  `,
})
export class Performances {
  protected readonly game = inject(Game);
  protected readonly s = this.game.state;
  protected readonly def = this.game.def;
  protected readonly timeLabel = timeLabel;
  protected readonly val = val;

  protected readonly targets = signal<Partial<Record<string, string>>>({});
  protected readonly mantleSelf = signal(false);

  protected readonly cards = computed<Card[]>(() => {
    const def = this.def();
    return def.resources
      .filter(r => !r.internal && r.recharge !== 'never' && r.uses.length)
      .flatMap(r => r.uses.map(u => ({
        r, u, key: `${r.id}:${u.id}`,
        target: !!u.effect?.target,
        mantle: !!def.mantle && def.mantle.resource === r.id && u.id === 'mantle',
      })));
  });

  protected readonly effects = computed(() => {
    const now = this.game.now();
    return this.s().effects
      .filter(e => e.tag === 'inspiration-given' || e.tag === 'performance')
      .map(e => {
        const total = e.endsAt === null ? 0 : e.endsAt - e.startedAt;
        const left = e.endsAt === null ? null : Math.max(0, e.endsAt - now);
        return {
          ...e, left: left === null ? 'until ended' : formatRemaining(left), mins: left === null ? 0 : Math.max(1, Math.ceil(left / 60)),
          pct: left === null || !total ? 100 : Math.max(0, Math.min(100, (left / total) * 100)),
        };
      });
  });

  protected left(r: ResourceDef): number { return this.s().resources[r.id] ?? 0; }
  protected recharge(r: ResourceDef): string { return r.recharge === 'short' ? 'back on a short rest' : r.recharge === 'long' ? 'back on a long rest' : 'doesn’t recharge'; }
  protected setTarget(key: string, v: string): void { this.targets.update(t => ({ ...t, [key]: v })); }

  protected verb(c: Card): string {
    if (c.u.time === 'minute') return `${c.u.label.replace(/^Begin the /, 'Begin ')}`;
    return c.mantle ? (this.mantleSelf() ? 'Inspire allies and me' : 'Inspire allies') : c.u.label;
  }

  private action(c: Card): Action {
    const target = (this.targets()[c.key] ?? '').trim();
    return {
      type: 'useResource', resource: c.r.id, use: c.u.id,
      ...(c.target && target ? { target } : {}),
      ...(c.mantle ? { includeSelf: this.mantleSelf() } : {}),
    };
  }

  /** Dry run: why the engine would refuse it now (bonus action used, in combat, incapacitated…). */
  protected why(c: Card): string | null { return refusal(this.def(), this.s(), this.action(c)); }

  protected editLeft(id: string, e: Event): void {
    const v = intVal(e);
    if (v !== null && v > 0) this.game.act({ type: 'editEffect', id, remainingSec: v * 60 }, { quiet: true });
  }

  protected use(c: Card): void {
    if (this.game.act(this.action(c))) this.setTarget(c.key, '');
  }
}
