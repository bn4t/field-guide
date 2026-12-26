import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MINUTE, formatClock, formatDuration } from '../../../engine/core';
import { longRestIn } from '../../../engine/derive';
import { Game } from '../../game/game';
import { Icon } from '../../ui/ui';
import { DeathPanel } from './death';
import { EffectsList } from './effects';
import { HitDice } from './hit-dice';
import { QuickChecks } from './quick-checks';
import { OptCards } from './option-cards';
import { buildOptions, pickTop, sortAll } from './options';
import { probe, timeChanges } from './probe';

/** Out of combat: the character's banner, class tools, running timers and the clock. */
@Component({
  selector: '[fg-play-explore]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, DeathPanel, EffectsList, HitDice, OptCards, QuickChecks],
  host: { style: 'display: contents' },
  template: `
    <div fg-play-death></div>
    <div class="scene" [class.plain]="!def().banner">
      @if (def().banner; as b) { <img [src]="b.src" [alt]="b.alt"> }
      <div class="cap" [title]="caption()">
        <div class="tags">
          <span title="Game time"><fg-icon name="clock" s />{{ clock() }}</span>
          @if (restTag(); as r) { <span [title]="r.title">{{ r.text }}</span> }
        </div>
        <h2>{{ def().name }}</h2><p>{{ caption() }}</p>
      </div>
    </div>

    <div class="timeline" role="group" aria-label="Time and rest">
      @if (s().rest) {
        <button class="btn" type="button" (click)="game.open({ kind: 'rest', rest: 'short' })"><fg-icon name="dice" s />Hit Dice <span class="x">{{ s().hitDice }}</span></button>
      } @else {
        <button class="btn" type="button" (click)="game.open({ kind: 'rest', rest: 'short' })"><fg-icon name="moon" s />Short rest</button>
      }
      <button class="btn" type="button" (click)="game.open({ kind: 'rest', rest: 'long' })">Long rest</button>
      @for (step of skips(); track step.minutes) {
        <button class="btn" type="button" [class.time-warn]="step.warning" [title]="step.title" (click)="advance(step.minutes, step.warning)">
          +{{ step.minutes }} min@if (step.warning) {<fg-icon name="warn" s />}
        </button>
      }
      <button class="btn" type="button" (click)="game.open({ kind: 'time' })"><fg-icon name="clock" s /><span class="tl-full">Advance time…</span><span class="tl-short">Time…</span></button>
      <span class="tl-start">
        <button class="chk" type="button" [attr.aria-pressed]="surprised()" title="The DM says you’re surprised: no moves or actions on your first turn" (click)="surprised.set(!surprised())"><i>@if (surprised()) {<fg-icon name="check" s />}</i>Surprised</button>
        <button class="btn pri" type="button" (click)="startCombat()"><fg-icon name="swords" s />Start combat</button>
      </span>
    </div>

    <fg-hit-dice />
    @if (active()) {
      <div fg-play-fx [limit]="3" role="group" aria-label="Active effects"></div>
    }
    @if (!game.down() && !s().rest) { <fg-quick-checks /> }

    <div class="sl">{{ def().className }} tools
      <span class="sl-r">
        <button type="button" (click)="game.open({ kind: 'effect' })">+ Track an effect</button>
        @if (opts().length > 4) { <button type="button" [attr.aria-expanded]="all()" (click)="all.set(!all())">{{ all() ? 'Show top four' : 'Show all ' + opts().length }}</button> }
      </span>
    </div>
    <fg-opt-cards [opts]="shown()" empty="No class tools to use right now." />

  `,
})
export class ExploreBoard {
  protected readonly game = inject(Game);
  protected readonly s = this.game.state;
  protected readonly def = this.game.def;
  protected readonly all = signal(false);
  protected readonly surprised = signal(false);

  protected readonly opts = computed(() => buildOptions({
    game: this.game, def: this.def(), s: this.s(), mode: 'explore', resolving: this.game.resolving(), resolve: r => this.game.resolving.set(r),
  }));
  protected readonly shown = computed(() => this.all() ? sortAll(this.opts()) : pickTop(this.opts(), 4, false));

  protected readonly caption = computed(() => {
    const d = this.def();
    const campaign = this.game.campaign();
    return `Level ${d.level} · ${d.subclass.replace(/^College of (the )?/, '')} ${d.className} · ${campaign}`;
  });
  protected readonly clock = computed(() => formatClock(this.game.now()));

  /** When the next long rest can start, as the engine's 24-hour rule sees it. */
  protected readonly restTag = computed<{ text: string; title: string } | null>(() => {
    const s = this.s();
    if (s.rest) return { text: 'Short rest open', title: 'Spend Hit Dice, then finish the rest' };
    const p = probe(this.def(), s, { type: 'longRest' });
    if (p.ok) return { text: 'Long rest available', title: 'Eight hours, at least six asleep' };
    if (p.code === 'long-rest-too-soon') {
      return { text: `Long rest in ${formatDuration(longRestIn(s))}`, title: p.error ?? '' };
    }
    if (p.code === 'long-rest-no-hp') return { text: 'Long rest needs 1 HP', title: p.error ?? '' };
    return null;
  });

  protected readonly active = computed(() => {
    const s = this.s();
    return !!(s.conc || s.effects.length || s.cannon || s.temp || s.death.wakesAt ||
      s.conditions.some(c => c.endsAt !== null || c.until || c.save));
  });

  protected readonly skips = computed(() => [1, 10].map(minutes => {
    const s = this.s();
    const result = probe(this.def(), s.rest ? { ...s, rest: null } : s, { type: 'advance', seconds: minutes * MINUTE });
    const ends = timeChanges(result, s.clock.now).map(e => e.text);
    const warning = !!s.rest || !!ends.length;
    const title = warning ? 'Review before advancing · ' + (s.rest ? 'This closes your short rest.' : ends.join(' ')) : 'Advance to ' + formatClock(result.state.clock.now);
    return { minutes, warning, title };
  }));

  protected advance(minutes: number, warning: boolean): void {
    const seconds = minutes * MINUTE;
    if (warning) this.game.open({ kind: 'time', seconds });
    else this.game.moveOn({ type: 'advance', seconds });
  }

  protected startCombat(): void {
    this.game.moveOn({ type: 'startCombat', surprised: this.surprised() }, () => this.surprised.set(false));
  }
}
