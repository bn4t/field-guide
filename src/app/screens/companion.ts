import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Game } from '../game/game';
import { Performances } from './reference/performances';
import { Workshop } from './reference/workshop';

/** Companion screen: the Eldritch Cannon workshop for an Artillerist, class performances otherwise. */
@Component({
  selector: '[fg-companion]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Workshop, Performances],
  host: { class: 'content' },
  template: `
    @if (game.def().cannon) { <fg-workshop /> } @else { <fg-performances /> }
  `,
})
export class CompanionScreen {
  protected readonly game = inject(Game);
}
