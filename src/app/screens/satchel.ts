import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { formatDuration } from '../../engine/core';
import { HandItemDef, InventoryItem, ResourceDef, ResourceUseDef } from '../../engine/defs';
import { focusReady, handItem, handItems, toolsReady } from '../../engine/derive';
import { Hand, Via } from '../../engine/engine';
import { RollResult } from '../../engine/dice';
import { Game } from '../game/game';
import { probe } from './play/probe';
import { Icon, FocusOnRender } from '../ui/ui';
import { intVal, refusal, timeLabel, val } from './reference/util';

const SIDES: Hand[] = ['left', 'right'];

@Component({
  selector: '[fg-satchel]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, FocusOnRender, NgTemplateOutlet],
  host: { class: 'content' },
  template: `
    <div class="hd sat-nav">
      <h2>Inventory &amp; hands</h2>
      <p [title]="interactions()">{{ interactions() }}</p>
      <div class="act">
        <button type="button" class="btn" (click)="handsSection.scrollIntoView()">Hands</button>
        <button type="button" class="btn" (click)="inventory.focus(); inventory.scrollIntoView()">Items</button>
        @if (consumables().length || ammo().length) {
          <button type="button" class="btn" (click)="supplies.focus()">Consumables</button>
        }
        <button type="button" class="btn" (click)="newItem.focus()"><fg-icon name="plus" s />Add item</button>
      </div>
    </div>

    <div #handsSection class="sat-top">
      <section class="sat-hands" aria-label="Hands">
        <div class="sl">In hand<span>{{ focusLine() }}</span></div>
        <div class="handbox">
          @for (h of hands(); track h.side) {
            <div class="hand" [class.empty-hand]="!h.item">
              <small>{{ h.side === 'left' ? 'Left hand' : 'Right hand' }}</small>
              <b>{{ h.label }}</b>
              @if (h.tags) { <span class="hint">{{ h.tags }}</span> }
              @if (h.id) {
                <div class="row-btns">
                  <button class="btn" type="button" [title]="h.stowTitle" (click)="stow(h.side, h.item)">{{ h.stowLabel }}</button>
                  @if (!h.item?.worn) { <button class="btn ghost" type="button" title="Let go of it: no action needed" (click)="game.act({ type: 'drop', hand: h.side })">Drop</button> }
                </div>
              } @else {
                <span class="hint">Free: somatic components, grapples, catching things.</span>
              }
            </div>
          }
        </div>
        @if (shieldNote(); as t) { <p class="hint">{{ t }}</p> }
        @if (ground().length) {
          <div class="sl">On the ground<span>dropped or thrown · picking up is an object interaction</span></div>
          <div class="rows">
            @for (g of ground(); track g.item.id) {
              <div class="row">
                <span class="t"><b>{{ g.item.label }}</b>@if (g.off) {<small>{{ g.off }}</small>}</span>
                <span class="r">
                  <button class="btn" type="button" [disabled]="!!g.off && !g.action" (click)="pickUp(g.item.id, g.off ? 'action' : 'free')">Pick up{{ g.off && g.action ? ' (action)' : '' }}</button>
                </span>
              </div>
            }
          </div>
        }
      </section>

      <section class="sat-draw" aria-label="Draw an item">
        <div class="sl">Draw<span>weapons, foci, tools and consumables</span></div>
        <div class="rows">
          @for (d of drawable(); track d.item.id) {
            <ng-container *ngTemplateOutlet="drawRow; context: { $implicit: d }" />
          } @empty {
            <div class="empty">Everything you’d draw is already in hand.</div>
          }
        </div>
        @if (other().length) {
          <details class="sat-other">
            <summary>Hold something else… <span class="muted">{{ other().length }}</span></summary>
            <div class="rows">
              @for (d of other(); track d.item.id) { <ng-container *ngTemplateOutlet="drawRow; context: { $implicit: d }" /> }
            </div>
          </details>
        }
        <ng-template #drawRow let-d>
          <div class="row">
            <span class="t"><b>{{ d.item.label }}</b>@if (d.tags) {<small>{{ d.tags }}</small>}</span>
            <span class="r" role="group" [attr.aria-label]="d.verb + ' ' + d.item.label">
              @if (d.item.hands === 2) {
                @let b = plan(d.item, 'right');
                <button class="btn" type="button" [title]="b.title" (click)="draw(d.item, 'right')">{{ b.swap ? 'Swap in' : d.verb + ' with' }} both hands{{ b.cost ? ' (action)' : '' }}</button>
              } @else {
                @let l = plan(d.item, 'left');
                @let r = plan(d.item, 'right');
                <button class="btn" type="button" [title]="l.title" (click)="draw(d.item, 'left')">{{ d.item.donAction ? 'Don left' : l.swap ? 'Swap left' : 'Left' }}{{ l.cost ? ' (action)' : '' }}</button>
                <button class="btn" type="button" [title]="r.title" (click)="draw(d.item, 'right')">{{ r.swap ? 'Swap right' : 'Right' }}{{ r.cost ? ' (action)' : '' }}</button>
              }
            </span>
          </div>
        </ng-template>
      </section>
    </div>

    <div class="sat-grid">
      <section class="panel" aria-label="Inventory">
        <h3><fg-icon name="bag" s />Inventory<span class="r muted sat-count">{{ s().inventory.length }} items</span></h3>
        <input #inventory class="inp" type="search" aria-label="Find inventory items" placeholder="Search items and notes" [value]="filter()" (input)="filter.set(inventory.value)">
        <div class="rows">
          @for (item of items(); track item.id) {
            @if (editing() === item.id) {
              <form class="sat-edit" (submit)="$event.preventDefault(); saveEdit(item)" (keydown.escape)="editing.set(null)">
                <input id="fg-edit-name" class="inp" type="text" aria-label="Item name" [value]="item.name">
                <input id="fg-edit-notes" class="inp" type="text" aria-label="Notes" placeholder="Notes" [value]="item.notes">
                <div class="row-btns"><button class="btn pri" type="submit">Save</button><button class="btn ghost" type="button" (click)="editing.set(null)">Cancel</button></div>
              </form>
            } @else if (confirming() === item.id) {
              <div class="row sat-confirm" (keydown.escape)="confirming.set(null); back.set(item.id)">
                <span class="t"><b>Remove {{ item.name }}?</b><small>{{ heldNote(item) }}</small></span>
                <span class="r"><button class="btn danger" type="button" (click)="remove(item)">Remove</button><button class="btn ghost" type="button" fgFocus (click)="confirming.set(null); back.set(item.id)">Keep</button></span>
              </div>
            } @else {
              <div class="row" [class.zero]="item.quantity === 0">
                <span class="t"><b [title]="item.name">{{ item.name }}</b>@if (item.notes) {<small [title]="item.notes">{{ item.notes }}</small>}</span>
                <span class="r">
                  <span class="qty" role="group" [attr.aria-label]="item.name + ' quantity'">
                    <button type="button" aria-label="One fewer" [disabled]="item.quantity < 1" (click)="qty(item, item.quantity - 1)"><fg-icon name="minus" s /></button>
                    @if (game.edit()) {
                      <input class="edit-num" type="number" min="0" max="9999" [value]="item.quantity" [attr.aria-label]="item.name + ' quantity'" (change)="qtyInput(item, $event)">
                    } @else { <b>{{ item.quantity }}</b> }
                    <button type="button" aria-label="One more" (click)="qty(item, item.quantity + 1)"><fg-icon name="plus" s /></button>
                  </span>
                  <button class="btn ghost sat-mini" type="button" [attr.aria-label]="'Edit ' + item.name" (click)="startEdit(item)">Edit</button>
                  <button class="ib" type="button" [attr.aria-label]="'Remove ' + item.name" title="Remove" [fgFocus]="back() === item.id" (click)="back.set(null); confirming.set(item.id)"><fg-icon name="x" s /></button>
                </span>
              </div>
            }
          } @empty {
            <div class="empty">
              @if (filter()) { No matching items. <button type="button" class="link" (click)="filter.set(''); inventory.focus()">Clear search</button> }
              @else { The satchel is empty. }
            </div>
          }
        </div>
        <form class="sat-add" (submit)="$event.preventDefault(); add()">
          <input #newItem id="fg-add-name" class="inp" type="text" placeholder="Add an item" aria-label="New item name">
          <input id="fg-add-qty" class="inp num" type="number" min="1" max="9999" value="1" aria-label="Quantity">
          <input id="fg-add-notes" class="inp" type="text" placeholder="Notes" aria-label="New item notes">
          <button class="btn" type="submit"><fg-icon name="plus" s />Add</button>
        </form>
      </section>

      <div #supplies id="fg-supplies" tabindex="-1" class="sat-side">
        @for (r of ammo(); track r.id) {
          <section class="panel" [attr.aria-label]="r.name">
            <h3>{{ r.name }}<span class="r"><span class="tag">{{ fired(r) }} fired</span></span></h3>
            <div class="big-stat">
              @if (game.edit()) { <input class="edit-num" type="number" min="0" [max]="r.max" [value]="left(r)" [attr.aria-label]="r.name + ' left'" (change)="editRes(r, $event)"> }
              @else { <b class="num">{{ left(r) }}</b> }
              <span>/ {{ r.max }} left</span>
            </div>
            <p>{{ r.desc }}</p>
            <div class="row-btns">
              <button class="btn" type="button" [disabled]="!!recoverWhy(r)" [title]="recoverWhy(r) ?? 'One minute of searching: half of those fired, rounded down'" (click)="game.act({ type: 'recoverAmmo', resource: r.id })">Recover half after the fight</button>
              @if (recoverWhy(r); as why) { <span class="hint">{{ why }}</span> }
            </div>
          </section>
        }

        @if (consumables().length) {
          <section class="panel" aria-label="Consumables">
            <h3>Consumables</h3>
            <div class="rows">
              @for (r of consumables(); track r.id) {
                <div class="row sat-cons">
                  <span class="t"><b>{{ r.name }}</b><small [title]="r.desc">{{ r.desc }}</small></span>
                  <span class="r">
                    @if (game.edit()) { <input class="edit-num" type="number" min="0" [max]="r.max" [value]="left(r)" [attr.aria-label]="r.name" (change)="editRes(r, $event)"> }
                    @else { <b class="num">{{ left(r) }}</b><span class="muted">/ {{ r.max }}</span> }
                    @for (u of r.uses; track u.id) {
                      <button class="btn" type="button" [disabled]="left(r) < 1" [title]="u.note" (click)="use(r, u)">{{ u.label }}@if (game.combat() && u.time !== 'free') {<span class="x">{{ timeLabel(u.time, u.seconds).toLowerCase() }}</span>}</button>
                    }
                  </span>
                </div>
              }
            </div>
            @if (healOffer(); as o) {
              <div class="row-btns">
                <span class="muted">{{ o.label }}: {{ o.total }}.</span>
                <button class="btn" type="button" (click)="applyHeal()"><fg-icon name="heart" s />Heal yourself +{{ o.total }}</button>
                <button class="btn ghost" type="button" (click)="healOffer.set(null)">It was for someone else</button>
              </div>
            }
          </section>
        }

        @if (def().magicalTinkering; as mt) {
          <section class="panel" aria-label="Magical Tinkering">
            <h3><fg-icon name="sparkle" s />Magical Tinkering<span class="r"><span class="tag">{{ s().tinkered.length }}/{{ mt.max }}</span></span></h3>
            <p>Action, with thieves’ or artisan’s tools in hand: give a Tiny object light, a recorded message, a smell or sound, or a still image. Past {{ mt.max }}, the oldest ends.</p>
            @if (s().tinkered.length) {
              <div class="rows">
                @for (t of s().tinkered; track t.id) {
                  <div class="row">
                    <span class="t"><b [title]="t.text">{{ t.text }}</b><small>{{ since(t.at) }}</small></span>
                    <span class="r"><button class="btn ghost" type="button" title="End it (an action)" (click)="game.act({ type: 'untinker', id: t.id })">End</button></span>
                  </div>
                }
              </div>
            }
            <form class="inline-form" (submit)="$event.preventDefault(); tinker()">
              <input id="fg-tinker" class="inp sat-grow" type="text" maxlength="180" placeholder="A brass button that hums when tapped" aria-label="Tiny object and its property">
              <button class="btn" type="submit">Tinker</button>
            </form>
            @if (!toolsReady()) { <p class="hint warn">Needs thieves’ tools or artisan’s tools in hand.</p> }
          </section>
        }
      </div>
    </div>
  `,
})
export class SatchelScreen {
  protected readonly game = inject(Game);
  protected readonly s = this.game.state;
  protected readonly def = this.game.def;
  protected readonly timeLabel = timeLabel;

  protected readonly filter = signal('');
  protected readonly items = computed(() => {
    const q = this.filter().trim().toLowerCase();
    return this.s().inventory.filter(item => item.id === this.editing() || `${item.name} ${item.notes}`.toLowerCase().includes(q));
  });
  protected readonly editing = signal<string | null>(null);
  protected readonly confirming = signal<string | null>(null);
  protected readonly back = signal<string | null>(null);
  protected readonly healOffer = signal<{ label: string; total: number; source: string } | null>(null);

  protected readonly toolsReady = computed(() => toolsReady(this.def(), this.s()));

  protected readonly interactions = computed(() => {
    const def = this.def();
    const c = this.s().combat;
    const t = this.game.turn();
    if (!c || !t) return 'Out of combat: drawing and stowing take no action.';
    if (!c.turn) return 'Draw and stow on your turn. Dropping something is always free.';
    if (def.houseRules.freeDrawStow) return `Free draw ${t.draw ? 'ready' : 'used'} · free stow ${t.stow ? 'ready' : 'used'} · then your action`;
    return `Free object interaction ${t.object ? 'ready: one draw or stow' : 'used: more cost your action'}`;
  });

  protected readonly focusLine = computed(() => {
    const def = this.def();
    if (!def.spellcasting.focusRequired) return '';
    return focusReady(def, this.s()) ? 'Spellcasting focus in hand' : 'No focus in hand: you can’t cast';
  });

  protected readonly shieldNote = computed(() => {
    const items = handItems(this.def(), this.s()).filter(h => h.donAction);
    return items.length ? `Donning or doffing ${items.map(h => h.label.toLowerCase()).join(' or ')} takes an action, even with a free interaction left.` : '';
  });

  /** Whether a draw or stow would use the free interaction or the action. The engine judges the click. */
  private via(kind: 'draw' | 'stow' | 'swap', item: HandItemDef | null): Via {
    if (item?.donAction) return 'action';
    const t = this.game.turn();
    if (!t || !this.s().combat?.turn) return 'free';
    const free = this.def().houseRules.freeDrawStow ? (kind === 'swap' ? t.draw && t.stow : t[kind]) : t.object;
    return free ? 'free' : 'action';
  }

  protected readonly hands = computed(() => {
    const def = this.def();
    const s = this.s();
    return SIDES.map(side => {
      const id = s.hands[side];
      const item = handItem(def, s, id);
      const both = !!id && s.hands.left === id && s.hands.right === id;
      const via = this.via('stow', item);
      const verb = item?.donAction ? 'Doff' : 'Stow';
      return {
        side, id, item,
        label: !id ? 'Empty' : item ? item.label + (both ? ' (both hands)' : '') : id === 'cannon' ? `${def.cannon?.name ?? 'Cannon'} (tiny)` : 'Something',
        tags: item ? tagLine(item, def.cannon?.name) : '',
        stowLabel: `${verb}${via === 'action' && (this.s().combat || item?.donAction) ? ' (action)' : ''}`,
        stowTitle: item?.donAction ? 'Takes an action (PHB p. 146)' : via === 'action' ? 'Your free interaction is used: this costs your action' : 'Put it away',
      };
    });
  });

  /** Everything you could draw now; the everyday list and "something else" split on the item's tags. */
  private readonly allDrawable = computed(() => {
    const def = this.def();
    const s = this.s();
    const held = new Set([s.hands.left, s.hands.right]);
    return handItems(def, s).filter(h => !held.has(h.id) && !h.dropped).map(item => {
      const via = this.via('draw', item);
      const cost = via === 'action' && (!!s.combat || !!item.donAction);
      return {
        item,
        tags: tagLine(item, def.cannon?.name),
        verb: item.donAction ? 'Don' : 'Draw',
        suffix: cost ? ' (action)' : '',
        title: item.donAction ? 'Takes an action (PHB p. 146)' : cost ? 'Your free interaction is used: this costs your action' : item.hands === 2 ? 'Needs both hands empty' : '',
      };
    });
  });
  protected readonly drawable = computed(() => this.allDrawable().filter(d => !d.item.incidental));

  /** Items lying where you dropped or threw them: a pick-up, then they're back in hand. */
  protected readonly ground = computed(() => {
    const def = this.def();
    const s = this.s();
    return handItems(def, s).filter(h => h.dropped).map(item => {
      const free = probe(def, s, { type: 'pickUp', item: item.id });
      const act = free.ok ? free : probe(def, s, { type: 'pickUp', item: item.id, via: 'action' });
      return { item, off: free.ok ? null : free.error, action: !free.ok && act.ok };
    });
  });
  protected pickUp(item: string, via: Via): void { this.game.act({ type: 'pickUp', item, via }); }
  protected readonly other = computed(() => this.allDrawable().filter(d => d.item.incidental));

  protected readonly ammo = computed(() => this.def().resources.filter(r => r.ammo && !r.internal));
  protected readonly consumables = computed(() => this.def().resources.filter(r => r.recharge === 'never' && !r.ammo && !r.internal));

  protected left(r: ResourceDef): number { return this.s().resources[r.id] ?? 0; }
  protected fired(r: ResourceDef): number { return this.s().ammoFired[r.id] ?? 0; }
  protected recoverWhy(r: ResourceDef): string | null {
    if (this.fired(r) < 1) return `Nothing fired since the last recovery.`;
    return refusal(this.def(), this.s(), { type: 'recoverAmmo', resource: r.id });
  }

  protected heldNote(item: InventoryItem): string {
    const s = this.s();
    const ids = new Set([`inventory:${item.id}`, ...this.def().handItems.filter(h => h.inventoryId === item.id).map(h => h.id)]);
    return SIDES.some(side => s.hands[side] && ids.has(s.hands[side]!)) ? 'You’re holding it: it leaves your hand too.' : 'Undo brings it back.';
  }

  protected since(at: number): string {
    const d = this.game.now() - at;
    return d < 60 ? 'just now' : `${formatDuration(d)} ago`;
  }

  // ── Actions ───────────────────────────────────────────────────

  protected stow(hand: Hand, item: HandItemDef | null): void {
    this.game.act({ type: 'stow', hand, via: this.via('stow', item) });
  }

  /**
   * What a draw into this hand would do: a plain draw, or a switch that stows what's there (one free
   * interaction per turn), and whether it costs the action.
   */
  protected plan(item: HandItemDef, hand: Hand): { swap: boolean; via: Via; cost: boolean; title: string } {
    const s = this.s();
    const held = item.hands === 2 ? [...new Set([s.hands.left, s.hands.right].filter(Boolean))] : [s.hands[hand]].filter(Boolean);
    const swap = held.length > 0;
    const via = this.via(swap ? 'swap' : 'draw', item);
    const cost = via === 'action' && (!!s.combat || !!item.donAction);
    const out = swap ? handItem(this.def(), s, held[0] ?? null)?.label ?? 'what you hold' : null;
    const title = item.donAction ? 'Takes an action (PHB p. 146)'
      : out ? `Stows ${out} and draws ${item.label}: ${cost ? 'your free switch is used, so this costs your action' : 'one free interaction'}`
      : cost ? 'Your free interaction is used: this costs your action' : '';
    return { swap, via, cost, title };
  }

  protected draw(item: HandItemDef, hand: Hand): void {
    const p = this.plan(item, hand);
    this.game.act({ type: 'equip', hand, item: item.id, via: p.via, ...(p.swap ? { swap: true } : {}) });
  }

  protected qty(item: InventoryItem, q: number): void {
    if (q < 0) return;
    this.game.act({ type: 'updateItem', id: item.id, quantity: q }, { quiet: true });
  }

  protected qtyInput(item: InventoryItem, e: Event): void {
    const v = intVal(e);
    if (v !== null && v >= 0 && v !== item.quantity) this.qty(item, v);
  }

  protected startEdit(item: InventoryItem): void {
    this.confirming.set(null);
    this.editing.set(item.id);
    setTimeout(() => (document.getElementById('fg-edit-name') as HTMLInputElement | null)?.focus());
  }

  protected saveEdit(item: InventoryItem): void {
    const name = (document.getElementById('fg-edit-name') as HTMLInputElement | null)?.value ?? item.name;
    const notes = (document.getElementById('fg-edit-notes') as HTMLInputElement | null)?.value ?? item.notes;
    if (name.trim() === item.name && notes.trim() === item.notes) { this.editing.set(null); return; }
    if (this.game.act({ type: 'updateItem', id: item.id, name, notes })) this.editing.set(null);
  }

  protected remove(item: InventoryItem): void {
    if (this.game.act({ type: 'removeItem', id: item.id })) this.confirming.set(null);
  }

  protected add(): void {
    const name = document.getElementById('fg-add-name') as HTMLInputElement | null;
    const qty = document.getElementById('fg-add-qty') as HTMLInputElement | null;
    const notes = document.getElementById('fg-add-notes') as HTMLInputElement | null;
    if (!name) return;
    const quantity = Math.max(1, Math.floor(Number(qty?.value) || 1));
    if (this.game.act({ type: 'addItem', name: name.value, quantity, notes: notes?.value ?? '' })) {
      this.filter.set('');
      name.value = '';
      if (notes) notes.value = '';
      if (qty) qty.value = '1';
      name.focus();
    }
  }

  protected editRes(r: ResourceDef, e: Event): void {
    const v = intVal(e);
    if (v !== null) this.game.act({ type: 'editResource', resource: r.id, value: v }, { quiet: true });
  }

  protected use(r: ResourceDef, u: ResourceUseDef): void {
    if (!this.game.act({ type: 'useResource', resource: r.id, use: u.id })) return;
    const spec = u.roll;
    if (spec) {
      this.game.roll({ undoAction: 'use', label: u.label, spec, mode: 'normal', ...(u.heals ? { then: (res: RollResult) => this.healOffer.set({ label: u.label, total: res.total, source: r.name }) } : {}) });
    }
  }

  protected applyHeal(): void {
    const o = this.healOffer();
    if (o && this.game.heal(o.total, o.source)) this.healOffer.set(null);
  }

  protected tinker(): void {
    const el = document.getElementById('fg-tinker') as HTMLInputElement | null;
    if (!el) return;
    if (this.game.act({ type: 'tinker', text: val({ target: el } as unknown as Event) })) el.value = '';
  }
}

function tagLine(h: HandItemDef, cannonName?: string): string {
  const t: string[] = [];
  if (h.hands === 2) t.push('two-handed');
  if (h.shieldAc) t.push(`+${h.shieldAc} AC`);
  if (h.tool) t.push('tools');
  if (h.focus) t.push('spellcasting focus');
  if (h.cannonTool && cannonName) t.push(`builds ${cannonName}`);
  if (h.donAction) t.push('don or doff: an action');
  return t.join(' · ');
}
