import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { handItems, hasCondition, rollAdvice, stabilizeKit } from '../../../engine/derive';
import { Action, CombatActionKind } from '../../../engine/engine';
import { Game } from '../../game/game';
import { Icon } from '../../ui/ui';
import { d20Spec, d20Text } from './format';
import { probe } from './probe';

type Ask = 'help' | 'hide' | 'search' | 'use-object' | 'grapple' | 'shove' | 'escape' | 'break-free' | 'stabilize-other' | 'ready' | 'object' | 'improvise';

interface Chip { id: CombatActionKind | Ask; label: string; hint: string; ask: boolean; off: string | null }

/** The other things a turn can hold: the engine's combat actions, Ready and the free object interaction. */
@Component({
  selector: '[fg-play-actions]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { style: 'display: contents' },
  template: `
    @if (ask() === null) {
      <div class="chips wrap" role="group" aria-label="Other actions">
        @for (c of chips(); track c.id) {
          <button class="chip" type="button" [class.on]="ask() === c.id" [class.dim]="!!c.off" [attr.aria-expanded]="c.ask ? ask() === c.id : null"
            [title]="c.off ?? c.hint" (click)="pick(c)">{{ c.label }}@if (c.off) {<span class="sr">, unavailable: {{ c.off }}</span>}</button>
        }
        @if (canDropProne()) {
          <button class="chip" type="button" title="Costs no movement; standing up again costs half your speed" (click)="game.act({ type: 'dropProne' })">Drop prone</button>
        }
        @for (d of dropped(); track d.id) {
          <button class="chip" type="button" [class.dim]="!!d.off" [title]="d.off ?? 'Your free object interaction; into a free hand'" (click)="game.act({ type: 'pickUp', item: d.id })">Pick up {{ d.label }}@if (d.off) {<span class="sr">, unavailable: {{ d.off }}</span>}</button>
        }
        @if (s().grappling; as g) {
          <button class="chip cond" type="button" [title]="'Let go of ' + g.target" (click)="game.act({ type: 'releaseGrapple' })">Release {{ g.target }}<fg-icon name="x" s /></button>
          <button class="chip" type="button" [attr.aria-pressed]="g.dragging" title="Dragging halves your speed" (click)="game.act({ type: 'setDragging', dragging: !g.dragging })">{{ g.dragging ? 'Stop dragging' : 'Drag them' }}</button>
        }
        <button class="chip" type="button" title="Every command: spells, items, rolls (⌘K)" (click)="game.open({ kind: 'palette' })">More…</button>
      </div>
      @if (offLine(); as why) { <p class="hint chips-why" aria-hidden="true">{{ why }}</p> }
      @if (game.combat(); as c) {
        <div class="position-options" role="group" aria-label="Your position">
          <span class="sit-l">Cover</span>
          <div class="seg">
            <button type="button" [attr.aria-pressed]="!s().cover" (click)="game.act({ type: 'setCover', cover: null }, { quiet: true })">None</button>
            <button type="button" [attr.aria-pressed]="s().cover === 'half'" title="+2 AC and DEX saves" (click)="game.act({ type: 'setCover', cover: 'half' }, { quiet: true })">Half +2</button>
            <button type="button" [attr.aria-pressed]="s().cover === 'three-quarters'" title="+5 AC and DEX saves" (click)="game.act({ type: 'setCover', cover: 'three-quarters' }, { quiet: true })">¾ +5</button>
          </div>
          <button class="chk" type="button" [attr.aria-pressed]="c.engaged" title="A hostile creature within 5 ft gives your ranged attacks disadvantage" (click)="game.act({ type: 'setEngaged', engaged: !c.engaged }, { quiet: true })"><i>@if (c.engaged) {<fg-icon name="check" s />}</i>Foe within 5 ft</button>
        </div>
      }
    } @else {
    <div class="ask-host" (keydown.escape)="ask.set(null)">
      <button class="ib ask-x" type="button" title="Back to all actions (Esc)" aria-label="Back to all actions" (click)="ask.set(null)"><fg-icon name="x" s /></button>
    @switch (ask()) {
      @case ('help') {
        <form class="ask" (submit)="$event.preventDefault(); run({ type: 'combatAction', kind: 'help', text: text() })">
          <span class="ask-l">Help who?</span>
          <input id="fg-ask" class="inp" type="text" maxlength="60" placeholder="Ally’s name" aria-label="Who you help" list="fg-party" (input)="text.set(val($event))">
          <button class="btn pri" type="submit">Help</button>
          <span class="hint">Advantage on their next check, or their next attack on a foe within 5 ft of you.</span>
        </form>
      }
      @case ('hide') {
        <div class="ask">
          <span class="ask-l">Stealth vs their passive Perception</span>
          <button class="btn" type="button" (click)="check('Stealth')"><fg-icon name="dice" s />Stealth <span class="x">{{ bonusText('Stealth') }}</span></button>
          <button class="btn pri" type="button" (click)="run({ type: 'combatAction', kind: 'hide', success: true })">Hidden</button>
          <button class="btn" type="button" (click)="run({ type: 'combatAction', kind: 'hide', success: false })">Not hidden</button>
        </div>
      }
      @case ('search') {
        <form class="ask" (submit)="$event.preventDefault(); run({ type: 'combatAction', kind: 'search', text: text() })">
          <span class="ask-l">Search</span>
          <input id="fg-ask" class="inp" type="text" maxlength="80" placeholder="For what? (optional)" aria-label="What you search for" (input)="text.set(val($event))">
          <button class="btn pri" type="submit">Search</button>
          <button class="btn" type="button" (click)="check('Perception')"><fg-icon name="dice" s />Perception <span class="x">{{ bonusText('Perception') }}</span></button>
          <button class="btn" type="button" (click)="check('Investigation')"><fg-icon name="dice" s />Investigation <span class="x">{{ bonusText('Investigation') }}</span></button>
        </form>
      }
      @case ('use-object') {
        <form class="ask" (submit)="$event.preventDefault(); useObject()">
          <span class="ask-l">Use an object</span>
          <input id="fg-ask" class="inp" type="text" maxlength="80" placeholder="What you do with it" aria-label="What you do" (input)="text.set(val($event))">
          @if (s().inventory.length) {
            <select class="sel" aria-label="Item it uses up" (change)="consume.set(val($event))">
              <option value="">Uses up nothing</option>
              @for (i of s().inventory; track i.id) { @if (i.quantity > 0) { <option [value]="i.id">Uses 1 {{ i.name }} ({{ i.quantity }})</option> } }
            </select>
          }
          <button class="btn pri" type="submit">Use</button>
        </form>
      }
      @case ('escape') {
        <div class="ask">
          <span class="ask-l">Escape: Athletics or Acrobatics vs their Athletics</span>
          <button class="btn" type="button" (click)="check('Athletics')"><fg-icon name="dice" s />Athletics <span class="x">{{ bonusText('Athletics') }}</span></button>
          <button class="btn" type="button" (click)="check('Acrobatics')"><fg-icon name="dice" s />Acrobatics <span class="x">{{ bonusText('Acrobatics') }}</span></button>
          <button class="btn pri" type="button" (click)="run({ type: 'combatAction', kind: 'escape', escapeFrom: 'grappled', success: true })">Escaped</button>
          <button class="btn" type="button" (click)="run({ type: 'combatAction', kind: 'escape', escapeFrom: 'grappled', success: false })">Still held</button>
        </div>
      }
      @case ('break-free') {
        <div class="ask">
          <span class="ask-l">Break free: Strength check against the DC (a net is 10)</span>
          <button class="btn" type="button" (click)="check('Athletics')"><fg-icon name="dice" s />Athletics <span class="x">{{ bonusText('Athletics') }}</span></button>
          <button class="btn pri" type="button" (click)="run({ type: 'combatAction', kind: 'escape', escapeFrom: 'restrained', success: true })">Free</button>
          <button class="btn" type="button" (click)="run({ type: 'combatAction', kind: 'escape', escapeFrom: 'restrained', success: false })">Still restrained</button>
        </div>
      }
      @case ('stabilize-other') {
        <form class="ask" (submit)="$event.preventDefault()">
          <span class="ask-l">Stabilise</span>
          <input id="fg-ask" class="inp" type="text" maxlength="60" placeholder="Who is down?" aria-label="Who you stabilise" list="fg-party" (input)="text.set(val($event))">
          @if (kit(); as k) {
            <button class="btn pri" type="button" [disabled]="k.left < 1" (click)="run({ type: 'combatAction', kind: 'stabilize-other', text: text(), useKit: true })">Healer’s kit <span class="x">{{ k.left }} left</span></button>
          }
          <button class="btn" type="button" (click)="check('Medicine')"><fg-icon name="dice" s />Medicine DC 10 <span class="x">{{ bonusText('Medicine') }}</span></button>
          <button class="btn" [class.pri]="!kit()" type="button" (click)="run({ type: 'combatAction', kind: 'stabilize-other', text: text(), success: true })">Stable</button>
          <button class="btn" type="button" (click)="run({ type: 'combatAction', kind: 'stabilize-other', text: text(), success: false })">Failed</button>
        </form>
      }
      @case ('ready') {
        <form class="ask" (submit)="$event.preventDefault(); readyIt()">
          <input id="fg-ask" class="inp grow" type="text" maxlength="160" placeholder="When… (a trigger you can see or hear)" aria-label="Trigger" (input)="text.set(val($event))">
          <input class="inp grow" type="text" maxlength="160" [placeholder]="weapon() ? 'I attack with ' + weaponName() : 'I will… (your response)'" aria-label="Response" (input)="text2.set(val($event))">
          <select class="sel" aria-label="Readied attack" (change)="weapon.set(val($event))">
            <option value="">Not an attack</option>
            @for (a of game.def().attacks; track a.id) { <option [value]="a.id">Attack: {{ a.name }}</option> }
          </select>
          <button class="btn pri" type="submit">Ready</button>
          <button class="btn ghost" type="button" title="Readying a spell holds it with concentration" (click)="game.go('spells')">A spell…</button>
        </form>
      }
      @case ('object') {
        <form class="ask" (submit)="$event.preventDefault(); run({ type: 'objectInteraction', text: text() })">
          <span class="ask-l">Free interaction</span>
          <input id="fg-ask" class="inp grow" type="text" maxlength="160" placeholder="Open a door, pick up a dagger…" aria-label="What you interact with" (input)="text.set(val($event))">
          <button class="btn pri" type="submit">Do it</button>
          <button class="btn ghost" type="button" (click)="game.go('satchel')">Draw or stow…</button>
        </form>
      }
      @case ('improvise') {
        <form class="ask" (submit)="$event.preventDefault(); run({ type: 'combatAction', kind: 'improvise', text: text() })">
          <span class="ask-l">Something else</span>
          <input id="fg-ask" class="inp grow" type="text" maxlength="160" placeholder="Describe what you try" aria-label="What you try" (input)="text.set(val($event))">
          <button class="btn pri" type="submit">Use my action</button>
        </form>
      }
    }

    @if (contest(); as k) {
      <form class="ask" (submit)="$event.preventDefault()">
        <span class="ask-l">{{ k === 'grapple' ? 'Grapple' : 'Shove' }}</span>
        <input id="fg-ask" class="inp" type="text" maxlength="60" placeholder="Target" aria-label="Target" (input)="text.set(val($event))">
        <button class="btn" type="button" (click)="check('Athletics')"><fg-icon name="dice" s />Athletics <span class="x">{{ bonusText('Athletics') }}</span></button>
        <button class="btn pri" type="button" (click)="run({ type: 'combatAction', kind: k, text: text(), success: true })">{{ k === 'grapple' ? 'Grappled' : 'Shoved' }}</button>
        <button class="btn" type="button" (click)="run({ type: 'combatAction', kind: k, text: text(), success: false })">Lost</button>
        <span class="hint">vs their Athletics or Acrobatics{{ k === 'shove' ? ' · prone or 5 ft away' : '' }}</span>
      </form>
    }
    </div>
    }
  `,
})
export class OtherActions {
  protected readonly game = inject(Game);
  protected readonly s = this.game.state;
  protected readonly ask = signal<Ask | null>(null);
  protected readonly text = signal('');
  protected readonly text2 = signal('');
  protected readonly flag = signal(false);
  protected readonly consume = signal('');
  protected readonly weapon = signal('');
  protected readonly weaponName = computed(() => this.game.def().attacks.find(a => a.id === this.weapon())?.name.toLowerCase() ?? '');

  /** Things you dropped or threw, with the reason a pick-up is blocked right now. */
  protected readonly dropped = computed(() => {
    const def = this.game.def();
    const s = this.s();
    return handItems(def, s).filter(h => h.dropped).map(h => {
      const p = probe(def, s, { type: 'pickUp', item: h.id });
      return { id: h.id, label: h.label, off: p.ok ? null : p.error };
    });
  });

  protected readyIt(): void {
    const w = this.weapon();
    const response = this.text2().trim() || (w ? `Attack with ${this.weaponName()}` : '');
    this.run({ type: 'ready', trigger: this.text(), response, ...(w ? { weapon: w, attack: true } : {}) });
  }

  protected readonly contest = computed<'grapple' | 'shove' | null>(() => { const a = this.ask(); return a === 'grapple' || a === 'shove' ? a : null; });

  protected readonly kit = computed(() => {
    const r = stabilizeKit(this.game.def());
    return r ? { left: this.s().resources[r.id] ?? 0 } : null;
  });

  protected readonly chips = computed<Chip[]>(() => {
    const def = this.game.def();
    const s = this.s();
    const off = (a: Action) => { const p = probe(def, s, a); return p.ok ? null : p.error; };
    const ca = (kind: CombatActionKind, extra: Partial<Extract<Action, { type: 'combatAction' }>> = {}) => off({ type: 'combatAction', kind, ...extra });
    const list: Chip[] = [
      { id: 'dash', label: 'Dash', hint: 'Double your movement this turn', ask: false, off: ca('dash') },
      { id: 'disengage', label: 'Disengage', hint: 'Your movement doesn’t provoke opportunity attacks this turn', ask: false, off: ca('disengage') },
      { id: 'dodge', label: 'Dodge', hint: 'Attacks against you have disadvantage, DEX saves advantage, until your next turn', ask: false, off: ca('dodge') },
      { id: 'help', label: 'Help', hint: 'Give an ally advantage', ask: true, off: ca('help', { text: 'x' }) },
      { id: 'hide', label: 'Hide', hint: 'Stealth check to become hidden', ask: true, off: ca('hide') },
      { id: 'ready', label: 'Ready', hint: 'Hold an action for a trigger; release it with your reaction', ask: true, off: off({ type: 'ready', trigger: 'x', response: 'x' }) },
      { id: 'search', label: 'Search', hint: 'Look for something: Perception or Investigation', ask: true, off: ca('search') },
      { id: 'use-object', label: 'Use an object', hint: 'Use an item that takes an action', ask: true, off: ca('use-object') },
      { id: 'grapple', label: 'Grapple', hint: 'Athletics contest; needs a free hand', ask: true, off: ca('grapple', { success: false }) },
      { id: 'shove', label: 'Shove', hint: 'Athletics contest: knock prone or push 5 ft', ask: true, off: ca('shove', { success: false }) },
    ];
    if (hasCondition(s, 'grappled')) list.push({ id: 'escape', label: 'Escape grapple', hint: 'Athletics or Acrobatics contest', ask: true, off: ca('escape', { escapeFrom: 'grappled', success: false }) });
    if (hasCondition(s, 'restrained')) list.push({ id: 'break-free', label: 'Break free', hint: 'A Strength check against the DC of the net, Web or rope', ask: true, off: ca('escape', { escapeFrom: 'restrained', success: false }) });
    list.push(
      { id: 'stabilize-other', label: 'Stabilise ally', hint: 'Medicine DC 10, or a healer’s kit use', ask: true, off: ca('stabilize-other', { success: false }) },
      { id: 'object', label: 'Object interaction', hint: 'One free interaction each turn', ask: true, off: off({ type: 'objectInteraction', text: 'x' }) },
      { id: 'improvise', label: 'Something else', hint: 'Any other action you describe', ask: true, off: ca('improvise', { text: 'x' }) },
    );
    return list;
  });

  /** Dropping prone is rare and costly to undo, so it lives here rather than beside the distance steppers. */
  protected readonly canDropProne = computed(() => !!this.game.combat()?.turn && !hasCondition(this.s(), 'prone') && this.game.state().hp > 0);

  /** Dimmed chips say why in words, not only in a tooltip: the commonest reason, with what it covers. */
  protected readonly offLine = computed(() => {
    const by = new Map<string, string[]>();
    for (const c of this.chips()) if (c.off) by.set(c.off, [...(by.get(c.off) ?? []), c.label]);
    if (!by.size) return null;
    const [why, labels] = [...by].sort((a, b) => b[1].length - a[1].length)[0];
    const others = this.chips().filter(c => c.off && c.off !== why).length;
    return `${labels.length > 3 ? 'Dimmed' : labels.join(', ')}: ${why}${others ? ` (${others} more for other reasons; hover for each)` : ''}`;
  });

  protected val(e: Event): string { return (e.target as HTMLInputElement | HTMLSelectElement).value; }

  protected pick(c: Chip): void {
    if (!c.ask) { this.game.act({ type: 'combatAction', kind: c.id as CombatActionKind }); this.ask.set(null); return; }
    const next = this.ask() === c.id ? null : c.id as Ask;
    this.ask.set(next);
    this.text.set(''); this.text2.set(''); this.flag.set(false); this.consume.set(''); this.weapon.set('');
    if (next) queueMicrotask(() => setTimeout(() => document.getElementById('fg-ask')?.focus()));
  }

  protected run(a: Action): void {
    if (this.game.act(a)) this.ask.set(null);
  }

  protected useObject(): void {
    const consume = this.consume();
    this.run({ type: 'combatAction', kind: 'use-object', text: this.text(), ...(consume ? { consume } : {}) });
  }

  protected bonus(skill: string): number { return this.game.n().skills.find(x => x.name === skill)?.bonus ?? 0; }
  protected bonusText(skill: string): string { return d20Text(this.bonus(skill)); }
  protected check(skill: string): void {
    // Conditions that affect checks (poisoned, exhaustion) apply when the tray is on Normal.
    const advice = rollAdvice(this.s(), 'check').mode;
    const mode = advice !== 'normal' && this.game.rollMode() === 'normal' ? advice : undefined;
    this.game.roll({ label: skill, spec: d20Spec(this.bonus(skill)), ...(mode ? { mode } : {}) });
  }
}
