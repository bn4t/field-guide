import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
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
    <div class="tb-l brand-strip">
      <span class="traffic"></span>
      <button class="brand" type="button" aria-label="Field Guide play board" (click)="game.go('play')">
        <span class="brand-mark"><fg-icon name="compass" /></span><b>Field Guide</b>
      </button>
      <button class="ib nav-toggle" type="button" [attr.aria-label]="compactNav() ? 'Open navigation' : game.settings().sidebar ? 'Hide sidebar' : 'Show sidebar'"
        (click)="compactNav() ? openNav.emit() : game.setSettings({ sidebar: !game.settings().sidebar })"><fg-icon [name]="compactNav() ? 'menu' : 'side'" /></button>
    </div>
    <div class="tb-c">
      <button class="ib back" aria-label="Back" [disabled]="!game.backStack().length" (click)="game.navigate('back')"><fg-icon name="chevron-right" /></button>
      <button class="ib" aria-label="Forward" [disabled]="!game.forwardStack().length" (click)="game.navigate('forward')"><fg-icon name="chevron-right" /></button>
      <button class="crumb-game" type="button" title="Saved games" (click)="game.go('library')">{{ game.campaign() }}</button>
      <span class="sep">/</span><b class="crumb-page">{{ page() }}</b>
      @if (game.combat(); as c) {
        @if (game.screen() !== 'play') { <button class="tb-pill" type="button" (click)="game.go('play')"><i></i>{{ c.turn ? 'Your turn' : c.round ? 'Round ' + c.round : 'Initiative' }}</button> }
      }
    </div>
    <div class="tb-r">
      <button class="k-pill" type="button" aria-label="Search actions and wiki" (click)="game.open({ kind: 'palette' })">
        <fg-icon name="search" /><span>Search actions &amp; wiki</span><kbd>{{ key }}K</kbd>
      </button>
      @if (statusButton()) { <button class="status-toggle" type="button" aria-label="Character status" [class.down]="game.down()" title="Character status" (click)="openStatus.emit()"><fg-icon name="heart" s />{{ game.state().hp }} HP</button> }
      <button class="ib toolbar-undo" type="button" [disabled]="!game.canUndo()" [title]="game.undoLabel() || 'Nothing to undo'" aria-label="Undo" (click)="game.undo()"><fg-icon name="undo" /></button>
      <button class="ib" type="button" popovertarget="fg-controls" aria-label="Board controls" title="Board controls"><fg-icon name="sliders" /></button>
      <div #controls popover id="fg-controls" class="board-controls" (keydown.escape)="$event.stopPropagation()">
        <button type="button" (click)="game.toggleEdit(); controls.hidePopover()"><fg-icon name="edit" />{{ game.edit() ? 'Finish editing' : 'Edit character values' }}<kbd>{{ key }}E</kbd></button>
        <button type="button" [disabled]="!game.canUndo()" (click)="game.undo(); controls.hidePopover()"><fg-icon name="undo" />Undo</button>
        <button type="button" [disabled]="!game.canRedo()" (click)="game.redo(); controls.hidePopover()"><fg-icon name="redo" />Redo</button>
        @if (game.native) { <button type="button" (click)="game.toggleHud(); controls.hidePopover()"><fg-icon name="hud" />Compact HUD</button> }
        <button type="button" (click)="controls.hidePopover(); game.go('library', 'fg-ally')"><fg-icon name="cog" />Party &amp; settings</button>
      </div>
      @if (game.edit()) { <button class="edit-done btn" type="button" (click)="game.toggleEdit()">Done editing</button> }
      <fg-save-status />
    </div>
  `,
})
export class Titlebar {
  protected readonly game = inject(Game);
  protected readonly key = MOD_KEY;

  readonly compactNav = input(false);
  readonly statusButton = input(false);
  readonly openNav = output<void>();
  readonly openStatus = output<void>();

  protected readonly page = computed(() => {
    const s = this.game.screen();
    const def = this.game.def();
    return SCREENS.find(x => x.id === s)?.label(def) ?? 'Saved games';
  });

}
