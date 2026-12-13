import { ChangeDetectionStrategy, Component, Directive, ElementRef, afterNextRender, computed, inject, input } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ICONS } from './icons';

export const MOD_KEY = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl ';

/** `<fg-icon name="shield" s />`: an inline stroke icon. `s` makes it 14 px. */
@Component({
  selector: 'fg-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `<svg class="i" [class.s]="s() !== undefined && s() !== false" viewBox="0 0 24 24" aria-hidden="true" [innerHTML]="svg()"></svg>`,
})
export class Icon {
  private readonly sanitizer = inject(DomSanitizer);
  readonly name = input.required<string>();
  readonly s = input<boolean | '' | undefined>(undefined);
  // Static, compile-time icon paths only.
  protected readonly svg = computed<SafeHtml>(() => this.sanitizer.bypassSecurityTrustHtml(ICONS[this.name()] ?? ''));
}

/** Slot / resource pips. */
@Component({
  selector: 'fg-pips',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `<span class="pips" [class.dia]="dia()" [class.sm]="sm()" [attr.aria-label]="on() + ' of ' + max()" role="img">@for (i of dots(); track $index) {<i [class.on]="i"></i>}</span>`,
})
export class Pips {
  readonly max = input.required<number>();
  readonly on = input.required<number>();
  readonly dia = input(false);
  readonly sm = input(false);
  protected readonly dots = computed(() => Array.from({ length: Math.max(0, Math.min(20, this.max())) }, (_, i) => i < this.on()));
}

/** Signed with a real minus sign: +3, −1. */
export const sg = (n: number): string => (n >= 0 ? '+' : '−') + Math.abs(n);

/** "Day 2 · 14:05" style relative label for a game-time distance, short. */
export function ago(seconds: number): string {
  if (seconds < 60) return 'now';
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h`;
  return `${Math.round(seconds / 86400)}d`;
}

/** Is a text field focused (so single-key shortcuts must not fire)? */
export function typing(target: EventTarget | null = typeof document !== 'undefined' ? document.activeElement : null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable;
}

/**
 * Focus this element when it first renders (when the input is true or bare).
 * For controls that replace the one that had focus: a confirmation's safe option, the opener after Cancel.
 */
@Directive({ selector: '[fgFocus]' })
export class FocusOnRender {
  readonly fgFocus = input<boolean | ''>('');
  constructor() {
    const el = inject<ElementRef<HTMLElement>>(ElementRef);
    afterNextRender(() => { if (this.fgFocus() !== false) el.nativeElement.focus(); });
  }
}
