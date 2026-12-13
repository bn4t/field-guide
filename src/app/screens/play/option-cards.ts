import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { Icon } from '../../ui/ui';
import { Opt, OptBtn } from './options';

/** A grid of option cards (`.opts .opt`). Keeps what the player typed per card. */
@Component({
  selector: 'fg-opt-cards',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    <div class="opts" [hidden]="!opts().length && !empty()">
      @for (o of opts(); track o.key; let i = $index) {
        <article class="opt" [class.top]="i === 0 && top() && !o.off" [class.off]="!!o.off && !o.resolving" [class.resolving]="o.resolving">
          <div class="opt-h"><b>{{ o.title }}</b><span class="tag" [class.acc]="o.tone === 'acc'" [class.react]="o.tone === 'react'">{{ o.tag }}</span>
            @if (o.done; as done) { <button class="ib opt-x" type="button" title="Done with this" [attr.aria-label]="'Done with ' + o.title" (click)="done()"><fg-icon name="x" s /></button> }
          </div>
          <span class="meta" [title]="o.meta">{{ o.meta }}</span>
          <span class="spec" [title]="o.spec">{{ o.spec }}</span>
          @if (o.note; as n) {
            <span class="note" [class.good]="n.tone === 'good'" [class.warn]="n.tone === 'warn'" [class.conc]="n.tone === 'conc'" [title]="n.text"><fg-icon [name]="n.icon" s /><span class="t">{{ n.text }}</span></span>
          }
          <div class="row-btns">
            @if (o.field; as f) {
              <input class="inp opt-in" type="text" maxlength="60" list="fg-party" [placeholder]="f.placeholder" [attr.aria-label]="f.label"
                [value]="texts()[o.key] ?? ''" (input)="setText(o.key, $event)" (keydown.enter)="o.btns[0] && run(o, o.btns[0])">
            }
            @if (o.flag; as label) {
              <button class="chk ok opt-chk" type="button" [attr.aria-pressed]="!!flags()[o.key]" (click)="toggle(o.key)"><i>@if (flags()[o.key]) {<fg-icon name="check" s />}</i>{{ label }}</button>
            }
            @for (b of o.btns; track b.label) {
              <button class="btn" type="button" [class.pri]="b.pri && !o.off" [class.ghost]="b.ghost" [title]="b.title ?? ''" (click)="run(o, b)">
                @if (b.icon) {<fg-icon [name]="b.icon" s />}{{ b.label }}@if (b.x) { <span class="x">{{ b.x }}</span>}
              </button>
            }
          </div>
        </article>
      } @empty {
        <div class="empty opts-empty">{{ empty() }}</div>
      }
    </div>
  `,
})
export class OptCards {
  readonly opts = input.required<Opt[]>();
  /** Highlight the first card as the strongest. */
  readonly top = input(true);
  readonly empty = input('Nothing to do here right now.');

  protected readonly texts = signal<Record<string, string>>({});
  protected readonly flags = signal<Record<string, boolean>>({});

  protected setText(key: string, e: Event): void {
    const v = (e.target as HTMLInputElement).value;
    this.texts.update(t => ({ ...t, [key]: v }));
  }

  protected toggle(key: string): void { this.flags.update(f => ({ ...f, [key]: !f[key] })); }

  protected run(o: Opt, b: OptBtn): void {
    b.run({ text: this.texts()[o.key] ?? '', flag: !!this.flags()[o.key] });
    // A used card starts fresh next time.
    if (o.field) this.texts.update(t => ({ ...t, [o.key]: '' }));
  }
}
