import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { formatTimeOfDay, clockParts } from '../../engine/core';
import { Game, SCREENS } from '../game/game';
import { Icon, MOD_KEY } from '../ui/ui';

@Component({
  selector: 'fg-save-status',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'status' },
  template: `
    @if (game.saveFailed()) {
      <button class="saved failed" type="button" title="Browser storage failed. Export a backup before closing." (click)="game.exportToFile()">Not saved · Export</button>
    } @else {
      <span class="saved" [title]="game.native?.store?.location ?? 'Saved in this browser'"><i></i>Saved</span>
    }
  `,
})
export class SaveStatus {
  protected readonly game = inject(Game);
}

@Component({
  selector: '[fg-titlebar]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, SaveStatus],
  host: { class: 'tb' },
  template: `
    <div class="tb-l">
      <span class="traffic"></span>
      <button class="ib back" aria-label="Back" title="Back ({{key}}[)" [disabled]="!game.backStack().length" (click)="game.navigate('back')"><fg-icon name="chevron-right" /></button>
      <button class="ib" aria-label="Forward" title="Forward ({{key}}])" [disabled]="!game.forwardStack().length" (click)="game.navigate('forward')"><fg-icon name="chevron-right" /></button>
      <button class="ib" type="button" [attr.aria-label]="game.settings().sidebar ? 'Hide sidebar' : 'Show sidebar'" [attr.aria-pressed]="game.settings().sidebar" [title]="game.settings().sidebar ? 'Hide sidebar' : 'Show sidebar'" (click)="game.setSettings({ sidebar: !game.settings().sidebar })"><fg-icon name="side" /></button>
    </div>
    <div class="tb-c">
      @if (game.settings().sidebar) {
        <b>{{ game.def().short }}</b>
      } @else {
        <button class="tb-game" type="button" [title]="'Saved games · ' + game.campaign()" (click)="game.go('library')">
          <fg-icon name="folder" s /><b>{{ game.def().short }}</b><span>{{ game.campaign() }}</span>
        </button>
      }
      <span class="sep">/</span><span>{{ page() }}</span>
      @if (!game.settings().sidebar) {
        <button class="link" type="button" (click)="game.go('journal')">{{ game.session() ? 'Session ' + game.session()!.n : 'Sessions' }}</button>
      }
      <button type="button" class="tb-pill return-play" (click)="game.go('play')" [class.calm]="pill().calm" [class.bad]="pill().bad" [title]="'Go to Play · ' + pill().title"><i></i>{{ pill().text }}</button>
      @if (game.edit()) {
        <span class="tb-pill edit" title="Edits skip the rules and stay out of the journal"><i></i>Edit mode: rules off</span>
        <button class="btn sm edit-done" type="button" (click)="game.toggleEdit()"><fg-icon name="check" s />Done editing</button>
      }
    </div>
    <div class="tb-r">
      <div class="seg mode-lock" role="group" aria-label="Sheet mode">
        <button type="button" [attr.aria-pressed]="!game.edit()" (click)="game.edit() && game.toggleEdit()">Play</button>
        <button type="button" [attr.aria-pressed]="game.edit()" (click)="!game.edit() && game.toggleEdit()" title="Correct numbers directly ({{ key }}E)"><fg-icon name="lock" s />Edit</button>
      </div>
      <span class="vsep"></span>
      <button class="ib" type="button" [disabled]="!game.canUndo()" [attr.aria-label]="game.undoLabel() ? 'Undo: ' + game.undoLabel() : 'Undo'" [title]="game.undoLabel() ? 'Undo: ' + game.undoLabel() + ' (' + key + 'Z)' : 'Nothing to undo'" (click)="game.undo()"><fg-icon name="undo" /></button>
      <button class="ib" type="button" [disabled]="!game.canRedo()" title="Redo (⇧{{ key }}Z)" aria-label="Redo" (click)="game.redo()"><fg-icon name="redo" /></button>
      <button class="k-pill" type="button" (click)="game.open({ kind: 'palette' })"><fg-icon name="search" s /><span class="kp-long">Search actions &amp; wiki</span><span class="kp-short">Actions &amp; wiki</span><kbd>{{ key }}K</kbd></button>
      <button class="ib" type="button" [class.on]="game.hudOpen()" [attr.aria-pressed]="game.hudOpen()" [title]="game.native ? 'Compact HUD (⇧' + key + 'H)' : 'Compact HUD is available in the desktop app'" aria-label="Compact HUD" (click)="game.toggleHud()"><fg-icon name="hud" /></button>
      <fg-save-status />
    </div>
  `,
})
export class Titlebar {
  protected readonly game = inject(Game);
  protected readonly key = MOD_KEY;

  protected readonly page = computed(() => {
    const s = this.game.screen();
    const def = this.game.def();
    return SCREENS.find(x => x.id === s)?.label(def) ?? 'Play';
  });

  protected readonly pill = computed(() => {
    const g = this.game;
    const s = g.state();
    const now = s.clock.now;
    const time = `Day ${clockParts(now).day} · ${formatTimeOfDay(now)}`;
    if (g.dead()) return { text: 'Dead', calm: false, bad: true, title: time };
    if (g.dying()) return { text: 'Dying · death saves', calm: false, bad: true, title: time };
    const c = s.combat;
    if (c) {
      if (c.round === 0) return { text: 'Combat · waiting for your turn', calm: false, bad: false, title: time };
      return { text: `Round ${c.round} · ${c.turn ? 'your turn' : 'others act'}`, calm: !c.turn, bad: false, title: time };
    }
    if (s.rest) return { text: `Short rest · ${time}`, calm: true, bad: false, title: 'Spend Hit Dice, then finish the rest' };
    return { text: `Exploring · ${time}`, calm: true, bad: false, title: 'In-game clock' };
  });
}
