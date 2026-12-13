import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MINUTE, formatClock, formatDuration } from '../../../engine/core';
import { longRestIn } from '../../../engine/derive';
import { Game } from '../../game/game';
import { Icon } from '../../ui/ui';
import { DeathPanel } from './death';
import { EffectsList } from './effects';
import { HitDice } from './hit-dice';
import { OptCards } from './option-cards';
import { Resolving, buildOptions, pickTop, sortAll } from './options';
import { probe } from './probe';

/** Out of combat: the character's banner, class tools, running timers and the clock. */
@Component({
  selector: '[fg-play-explore]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, DeathPanel, EffectsList, HitDice, OptCards],
  host: { style: 'display: contents' },
  template: `
    <div fg-play-death></div>
    <div class="scene" [class.plain]="!def().banner">
      @if (def().banner; as b) { <img [src]="b.src" [alt]="b.alt"> }
      <div class="cap" [title]="caption()"><h2>{{ def().name }}</h2><p>{{ caption() }}</p></div>
      <div class="tags">
        <span title="Game time"><fg-icon name="clock" s /> {{ clock() }}</span>
        @if (restTag(); as r) { <span [title]="r.title">{{ r.text }}</span> }
      </div>
    </div>

    <div class="timeline" role="group" aria-label="Time and rest">
      @if (s().rest) {
        <button class="btn" type="button" [disabled]="s().hitDice < 1" (click)="hitDie()"><fg-icon name="dice" s />Spend Hit Die <span class="x">{{ s().hitDice }}</span></button>
      } @else {
        <button class="btn" type="button" (click)="game.open({ kind: 'rest', rest: 'short' })"><fg-icon name="moon" s />Short rest</button>
      }
      <button class="btn" type="button" (click)="game.open({ kind: 'rest', rest: 'long' })">Long rest</button>
      <button class="btn" type="button" (click)="advance(1)">+1 min</button>
      <button class="btn" type="button" (click)="advance(10)">+10 min</button>
      <button class="btn" type="button" (click)="game.open({ kind: 'time' })"><fg-icon name="clock" s />Advance time…</button>
      <span class="tl-start">
        <button class="chk" type="button" [attr.aria-pressed]="surprised()" title="The DM says you’re surprised: no moves or actions on your first turn" (click)="surprised.set(!surprised())"><i>@if (surprised()) {<fg-icon name="check" s />}</i>Surprised</button>
        <button class="btn pri" type="button" (click)="startCombat()"><fg-icon name="swords" s />Start combat</button>
      </span>
    </div>

    <fg-hit-dice />

    <div class="sl">{{ def().className }} tools
      <span class="sl-r">
        @if (opts().length > 4) { <button type="button" [attr.aria-expanded]="all()" (click)="all.set(!all())">{{ all() ? 'Show top four' : 'Show all ' + opts().length }}</button> }
      </span>
    </div>
    <fg-opt-cards [opts]="shown()" empty="No class tools to use right now." />

    <div class="sl">Active effects
      <span class="sl-r">counting down in game time
        <button type="button" (click)="game.open({ kind: 'effect' })">+ Track an effect</button>
      </span>
    </div>
    <div fg-play-fx [limit]="4"></div>

  `,
})
export class ExploreBoard {
  protected readonly game = inject(Game);
  protected readonly s = this.game.state;
  protected readonly def = this.game.def;
  protected readonly all = signal(false);
  protected readonly surprised = signal(false);
  private readonly resolving = signal<Resolving | null>(null);

  protected readonly opts = computed(() => buildOptions({
    game: this.game, def: this.def(), s: this.s(), mode: 'explore', resolving: this.resolving(), resolve: r => this.resolving.set(r),
  }));
  protected readonly shown = computed(() => this.all() ? sortAll(this.opts()) : pickTop(this.opts(), 4, false));

  protected readonly caption = computed(() => {
    const d = this.def();
    const campaign = this.game.campaign();
    return `${d.subclass.replace(/^College of (the )?/, '')} ${d.className} ${d.level} · ${campaign}`;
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

  protected advance(minutes: number): void { this.game.act({ type: 'advance', seconds: minutes * MINUTE }); }

  protected hitDie(): void {
    if (this.game.settings().physical) { document.getElementById('fg-hd-face')?.focus(); return; }
    this.game.act({ type: 'spendHitDie' });
  }

  protected startCombat(): void {
    if (this.game.act({ type: 'startCombat', surprised: this.surprised() })) this.surprised.set(false);
  }
}
