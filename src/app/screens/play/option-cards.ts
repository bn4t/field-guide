import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, computed, inject, input, signal } from '@angular/core';
import { Icon } from '../../ui/ui';
import { Opt, OptBtn } from './options';

const TOOL_ICONS: Record<string, string> = { spell: 'wand', cannon: 'cog', ammo: 'target', flash: 'bolt', tinker: 'sparkle', attack: 'swords', offhand: 'swords' };

/** A grid of option cards (`.opts .opt`). Keeps what the player typed per card. */
@Component({
  selector: 'fg-opt-cards',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    <div class="opts" [hidden]="!opts().length && !empty()">
      @for (o of opts(); track o.key; let i = $index) {
        <article class="opt" [class.with-result]="!!o.result" [class.top]="i === 0 && top() && !o.off" [class.off]="!!o.off && !o.resolving" [class.resolving]="o.resolving">
          <div class="opt-h"><span class="kit-icon"><fg-icon [name]="iconFor(o)" /></span><b>{{ o.title }}</b><span class="tag" [class.acc]="o.tone === 'acc'" [class.react]="o.tone === 'react'">{{ o.tag }}</span>
            @if (o.done; as done) { <button class="link opt-done" [class.finish]="o.result?.damage || o.result?.hit?.d20 === 1" type="button" [attr.aria-label]="'Done with ' + o.title" (click)="done()"><fg-icon name="check" s />Done</button> }
          </div>
          @if (o.result; as result) {
            <span class="spec" [title]="o.spec">{{ o.spec }}</span>
            <div class="strike" role="group" [attr.aria-label]="o.title + ' results'">
              @if (result.hit; as hit) {
                <div class="strike-roll" [class.miss]="hit.d20 === 1" [title]="hit.detail">
                  <strong>{{ hit.total }}</strong>
                  <span><b>To hit</b><small>{{ hit.detail }}</small></span>
                  @if (hit.d20 === 20) { <em class="nat crit">NAT 20</em> }
                  @if (hit.d20 === 1) { <em class="nat fumble">NAT 1</em> }
                </div>
              }
              @if (result.damage; as damage) {
                <div class="strike-roll damage" [title]="damage.detail">
                  <strong>{{ damage.total }}</strong>
                  <span><b>{{ damage.crit ? 'Critical damage' : 'Damage' }}</b><small>{{ damage.detail }}</small></span>
                </div>
              } @else {
                <span class="strike-next">
                  @switch (result.hit?.d20) {
                    @case (1) { Automatic miss. Choose Done. }
                    @case (20) { Critical hit. Double any damage dice. }
                    @default { Roll damage on a hit, or choose Done on a miss. }
                  }
                </span>
              }
            </div>
          } @else {
            <span class="meta" [title]="o.meta">{{ o.meta }}</span>
            <span class="spec" [title]="o.spec">{{ o.spec }}</span>
          }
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

  private readonly resolving = computed(() => this.opts().find(o => o.resolving)?.key);

  constructor() {
    const host = inject(ElementRef<HTMLElement>);
    // A spell cast near the bottom moves to the front. Keep its next roll in view.
    afterRenderEffect(() => {
      if (this.resolving()) host.nativeElement.querySelector('.resolving')?.scrollIntoView?.({ block: 'nearest' });
    });
  }

  protected iconFor(opt: Opt): string {
    return TOOL_ICONS[opt.key.split(':')[0]] ?? opt.btns[0]?.icon ?? 'sparkle';
  }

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
