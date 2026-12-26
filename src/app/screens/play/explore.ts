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
    <header class="board-heading">
      <h1>Play board</h1>
      <span class="explore-state" [class.down]="game.down()"><i></i>{{ activity() }}</span>
      <span class="board-clock"><fg-icon name="clock" s />{{ clock() }}</span>
    </header>
    <section class="character-cover" aria-label="Current character">
      <img class="cover-art" [src]="def().banner?.src ?? 'art/valley.webp'" [alt]="def().banner?.alt ?? ''">
      <div class="cover-copy">
        <span class="cover-meta">Level {{ def().level }} <i></i> {{ def().race }}</span>
        <h2>{{ def().name }}</h2>
        <p>{{ def().subclass }} · {{ def().background }}</p>
        <button type="button" (click)="game.go('sheet')">View character sheet<fg-icon name="arrow" s /></button>
      </div>
      <span class="cover-compass" aria-hidden="true"><fg-icon name="compass" /></span>
    </section>

    <section class="table-section" aria-labelledby="fg-table-title">
      <h2 id="fg-table-title" class="section-title">Table actions</h2>
      <div class="table-actions">
        <div class="table-card combat-action">
          <button class="table-primary" type="button" (click)="startCombat()">
            <span class="action-icon"><fg-icon name="swords" /></span><b>Start combat</b><fg-icon name="chevron-right" s />
          </button>
          <button class="table-secondary surprise" type="button" [attr.aria-pressed]="surprised()" title="No movement or actions on your first turn" (click)="surprised.set(!surprised())">
            <span>@if (surprised()) { <fg-icon name="check" s /> }</span>Surprised
          </button>
        </div>
        <div class="table-card rest-action">
          <button class="table-primary" type="button" (click)="game.open({ kind: 'rest', rest: 'short' })">
            <span class="action-icon"><fg-icon name="moon" /></span><b>{{ s().rest ? 'Manage rest' : 'Take a rest' }}</b><fg-icon name="chevron-right" s />
          </button>
          <div class="table-links">
            @if (s().rest) { <button type="button" (click)="game.open({ kind: 'rest', rest: 'short' })">Hit Dice ({{ s().hitDice }})</button> }
            @else { <button type="button" (click)="game.open({ kind: 'rest', rest: 'short' })">Short rest</button> }
            <i></i><button type="button" [title]="restAvailability()" (click)="game.open({ kind: 'rest', rest: 'long' })">Long rest</button>
          </div>
        </div>
        <div class="table-card time-action">
          <button class="table-primary" type="button" (click)="game.open({ kind: 'time' })">
            <span class="action-icon"><fg-icon name="clock" /></span><b>Advance time</b><fg-icon name="chevron-right" s />
          </button>
          <div class="table-links">
            @for (step of skips(); track step.minutes; let first = $first) {
              @if (!first) { <i></i> }
              <button type="button" [class.time-warn]="step.warning" [title]="step.title" (click)="advance(step.minutes, step.warning)">+{{ step.minutes }} min@if (step.warning) { <fg-icon name="warn" s /> }</button>
            }
          </div>
        </div>
      </div>
    </section>

    <fg-hit-dice />
    @if (active()) {
      <section class="kit-section" aria-labelledby="fg-effects-title">
        <div class="section-row"><h2 class="section-title" id="fg-effects-title">Active effects</h2>
          <button class="text-action" type="button" (click)="game.open({ kind: 'effect' })"><fg-icon name="plus" s />Track effect</button>
        </div>
        <div fg-play-fx [limit]="4"></div>
      </section>
    }
    @if (!game.down() && !s().rest) { <fg-quick-checks /> }

    <section class="kit-section" aria-labelledby="fg-kit-title">
      <div class="section-row">
        <h2 class="section-title" id="fg-kit-title">{{ def().className }} toolkit</h2>
        <div class="section-tools">
        @if (!active()) { <button class="text-action" type="button" (click)="game.open({ kind: 'effect' })"><fg-icon name="plus" s />Track effect</button> }
        @if (opts().length > 4) { <button type="button" class="text-action" [attr.aria-expanded]="all()" (click)="all.set(!all())">{{ all() ? 'Show top four' : 'View all ' + opts().length }}<fg-icon [name]="all() ? 'collapse' : 'arrow'" s /></button> }
        </div>
      </div>
      <fg-opt-cards [opts]="shown()" [top]="false" empty="No class tools to use right now." />
    </section>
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

  protected readonly activity = computed(() => {
    if (this.game.dead()) return 'Dead';
    if (this.game.dying()) return 'Death saves';
    if (this.game.down()) return 'Stable';
    return this.s().rest ? 'Resting' : 'Exploring';
  });
  protected readonly clock = computed(() => formatClock(this.game.now()));

  /** When the next long rest can start, as the engine's 24-hour rule sees it. */
  protected readonly restAvailability = computed(() => {
    const s = this.s();
    const result = probe(this.def(), s, { type: 'longRest' });
    if (result.ok) return 'Long rest available · 8 hours';
    if (result.code === 'long-rest-too-soon') return `Long rest in ${formatDuration(longRestIn(s))}`;
    return result.error ?? 'Long rest unavailable';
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
