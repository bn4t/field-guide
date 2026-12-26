import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { formatClock } from '../../engine/core';
import { Game } from '../game/game';
import { journalFocus } from '../power/recap';
import { Icon, MOD_KEY } from '../ui/ui';

/** The same editable pad as the character sheet. Only explicit excerpts go into the journal. */
@Component({
  selector: 'fg-notes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    <div class="scrim" (click)="game.close()"></div>
    <section class="dlg mid wide notes-dlg" role="dialog" aria-modal="true" aria-labelledby="notes-title">
      <div class="dlg-h">
        <span class="dlg-ico"><fg-icon name="scroll" /></span>
        <div>
          <h3 id="notes-title">Notes</h3>
          <p>{{ game.campaign() }} · {{ clock(game.now()) }}@if (game.combat()?.round) { · Round {{ game.combat()?.round }} }</p>
        </div>
        <button class="ib" type="button" aria-label="Close notes" (click)="game.close()"><fg-icon name="x" /></button>
      </div>
      <textarea #pad aria-label="Character notes" class="ta" rows="8" maxlength="20000"
        [value]="game.state().notes" (input)="write(pad.value)"
        (keydown)="onKey($event)" placeholder="Names, clues, promises, the way back out…"></textarea>
      <div class="pad-actions">
        <button type="button" class="btn" (click)="stamp()"><fg-icon name="clock" s />Insert time</button>
        <button type="button" class="btn" (click)="log()" title="Copy the selection or current line into the session journal">
          <fg-icon name="pin" s />Log to journal <kbd>{{ mod }}↵</kbd>
        </button>
        <span role="status">{{ feedback() || 'Selection or current line' }}</span>
      </div>
      @if (recent().length) {
        <section class="pad-recent" aria-label="Recent journal notes">
          <div class="sl">Recent journal notes<button type="button" class="link" (click)="showNotes()">View all notes</button></div>
          @for (e of recent(); track e.id) {
            <div><time class="num">{{ clock(e.at) }}@if (e.round) { · R{{ e.round }} }</time><span>{{ e.text }}</span></div>
          }
        </section>
      }
      <div class="foot">
        <span class="l" [class.warn]="game.saveFailed()">
          @if (game.saveFailed()) { Save failed. Export before closing the app. }
          @else { Autosaved on your character sheet }
          @if (game.state().notes.length >= 19000) { · {{ 20000 - game.state().notes.length }} characters left }
        </span>
        <button class="btn pri" type="button" (click)="game.close()">Done<kbd>Esc</kbd></button>
      </div>
    </section>
  `,
})
export class NotesDialog {
  protected readonly game = inject(Game);
  protected readonly mod = MOD_KEY;
  protected readonly clock = formatClock;
  protected readonly feedback = signal('');
  private readonly pad = viewChild.required<ElementRef<HTMLTextAreaElement>>('pad');
  protected readonly recent = computed(() => {
    const n = this.game.session()?.n;
    return this.game.journal().entries.filter(e => e.kind === 'memo' && e.session === n).slice(-3).reverse();
  });

  constructor() {
    afterNextRender(() => {
      const el = this.pad().nativeElement;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      el.scrollTop = el.scrollHeight;
    });
  }

  protected showNotes(): void {
    journalFocus.set('notes');
    this.game.go('journal');
  }

  protected write(text: string): void {
    this.feedback.set('');
    this.game.act({ type: 'setNotes', text });
  }

  protected stamp(): void {
    const el = this.pad().nativeElement;
    const i = el.selectionStart;
    const round = this.game.combat()?.round;
    const stamp = (i && el.value[i - 1] !== '\n' ? '\n' : '') + formatClock(this.game.now()) + (round ? ' · R' + round : '') + ' — ';
    el.focus();
    if (el.value.length + stamp.length > el.maxLength) { this.feedback.set('No room for the time'); return; }
    el.setRangeText(stamp, i, i, 'end');
    this.write(el.value);
  }

  protected log(): void {
    const el = this.pad().nativeElement;
    const { value, selectionStart: a, selectionEnd: b } = el;
    const end = value.indexOf('\n', a);
    const line = a !== b ? value.slice(a, b) : value.slice(value.slice(0, a).lastIndexOf('\n') + 1, end < 0 ? undefined : end);
    const text = line.trim();
    el.focus();
    if (!text || text.length > 500) { this.feedback.set(text ? 'Choose up to 500 characters' : 'Select text or write a line first'); return; }
    this.game.logNote(text);
    this.feedback.set('Added to the journal');
  }

  protected onKey(e: KeyboardEvent): void {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault();
      if (!e.repeat) this.log();
    }
  }
}
