import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject } from '@angular/core';
import { Game } from '../game/game';
import { ExploreBoard } from './play/explore';
import { TurnBoard } from './play/turn';
import { WaitBoard } from './play/waiting';

/**
 * The home screen. In combat it is the turn board (your turn) or the reaction
 * board (everyone else's turn, and before your first); out of combat it shows
 * class tools, running timers, rests and the clock. Dying puts the death save first.
 */
@Component({
  selector: '[fg-play]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ExploreBoard, TurnBoard, WaitBoard],
  host: { class: 'content play', '[class.in-combat]': '!!game.combat()' },
  template: `
    @if (game.combat(); as c) {
      @if (c.turn) { <div fg-play-turn></div> } @else { <div fg-play-wait></div> }
    } @else {
      <div fg-play-explore></div>
    }
  `,
})
export class PlayScreen {
  protected readonly game = inject(Game);
  private readonly board = computed(() => this.game.combat()?.turn);

  constructor() {
    const host = inject(ElementRef<HTMLElement>);
    // Start each combat phase at the top, even after scrolling through options.
    effect(() => { this.board(); host.nativeElement.scrollTop = 0; });
  }
}
