import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ABILITIES, Ability, EXHAUSTION, signed } from '../../engine/core';
import { preparedLimit } from '../../engine/derive';
import { CheckRolls } from '../game/check-rolls';
import { Game } from '../game/game';
import { Icon, FocusOnRender } from '../ui/ui';

/** The character sheet: who they are, every number, features, story, tips and notes. */
@Component({
  selector: '[fg-sheet]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, FocusOnRender],
  host: { class: 'content sh' },
  template: `
    <header class="sh-ban">
      <img [src]="def().banner?.src ?? 'art/valley.webp'" [alt]="def().banner?.alt ?? ''">
      <div class="sh-id">
        <span class="sh-av">@if (def().portrait; as p) {<img [src]="p.src" alt="">}</span>
        <div>
          <h2>{{ def().name }}</h2>
          <p>@if (def().epithet) { “{{ def().epithet }}” · } {{ def().race }} · {{ def().className }} {{ def().level }} ({{ def().subclass }})</p>
          <div class="sh-tags"><span>{{ def().background }}</span><span>{{ def().alignment }}</span><span>{{ def().size }}</span><span>Proficiency {{ sg(n().prof) }}</span></div>
        </div>
      </div>
    </header>

    <div class="sh-nav">
      <strong [title]="campaign()">{{ campaign() }}</strong>
      <button class="btn" type="button" (click)="features.focus()">Features</button>
      @if (def().backstory) { <button class="btn" type="button" (click)="story.focus()">Story</button> }
      <button class="btn" type="button" (click)="tips.focus()">Tips</button>
      <button class="btn" type="button" (click)="notes.focus()"><fg-icon name="scroll" s />Notes</button>
      <button class="btn" type="button" (click)="campaignName.focus(); campaignName.select()">Rename game</button>
    </div>
    <div class="abil" role="list" aria-label="Ability scores">
      @for (a of abilities; track a.id) {
        <div role="listitem" [title]="a.hint">
          <small>{{ a.short }}</small>
          <b class="num">{{ def().scores[a.id] }}</b>
          <span class="num">{{ sg(n().mods[a.id]) }} · save {{ sg(n().saves[a.id]) }}@if (prof(a.id)) {<i class="sh-dot" title="Proficient save"></i>}</span>
        </div>
      }
    </div>

    <div class="grid2">
      <section class="panel">
        <h3><fg-icon name="dice" s />Saves and skills</h3>
        <div class="sh-saves">
          @for (a of abilities; track a.id) {
            <span [class.on]="prof(a.id)"><i></i>{{ a.short }}<b class="num">{{ sg(n().saves[a.id]) }}</b></span>
          }
        </div>
        @for (note of def().saveNotes; track $index) { <p class="hint">{{ note }}</p> }
        <div class="sh-sk">
          @for (sk of n().skills; track sk.name) {
            <span [class.prof]="sk.rank === 1" [class.exp]="sk.rank === 2"><i aria-hidden="true">{{ sk.rank === 2 ? '◆' : sk.rank === 1 ? '●' : '' }}</i><em class="nm" [title]="sk.name">{{ sk.name }}@if (sk.rank) {<span class="sr">{{ sk.rank === 2 ? ', expertise' : ', proficient' }}</span>}</em><small>{{ short(sk.ability) }}</small><b class="num">{{ sg(sk.bonus) }}</b></span>
          }
        </div>
        @if (n().half) { <p class="hint">Jack of All Trades: {{ sg(n().half) }} on checks without proficiency, initiative included.</p> }
        <dl class="kv">
          <dt>Passive Perception</dt><dd class="num">{{ n().passivePerception + checks.passiveAdjustment() }}</dd>
          <dt>Passive Investigation</dt><dd class="num">{{ n().passiveInvestigation + checks.passiveAdjustment() }}</dd>
          <dt>Passive Insight</dt><dd class="num">{{ n().passiveInsight + checks.passiveAdjustment() }}</dd>
        </dl>
      </section>

      <section class="panel">
        <h3><fg-icon name="shield" s />Defense and health</h3>
        <dl class="kv">
          <dt>Armor Class</dt>
          <dd><b class="num">{{ game.ac() }}</b> <span class="muted">= {{ acLine() }}</span></dd>
          <dt>Hit points</dt>
          <dd>
            @if (game.edit()) {
              <input class="edit-num" type="number" min="0" [max]="game.hpMax()" [value]="s().hp" aria-label="Current HP" (change)="edit('hp', $event)">
            } @else { <b class="num">{{ s().hp }}</b> }
            <span class="muted"> / {{ game.hpMax() }}{{ game.hpMax() !== def().hpMax ? ' (halved by exhaustion)' : '' }}</span>
          </dd>
          <dt>Temporary HP</dt>
          <dd>
            @if (game.edit()) { <input class="edit-num" type="number" min="0" [value]="s().temp" aria-label="Temporary HP" (change)="edit('temp', $event)"> }
            @else { <span class="num">{{ s().temp || 'None' }}</span>@if (s().tempSource) {<span class="muted"> from {{ s().tempSource }}</span>} }
          </dd>
          <dt>Hit Dice</dt>
          <dd>
            @if (game.edit()) { <input class="edit-num" type="number" min="0" [max]="def().level" [value]="s().hitDice" aria-label="Hit Dice" (change)="edit('hitDice', $event)"> }
            @else { <span class="num">{{ s().hitDice }}</span> }
            <span class="muted"> / {{ def().level }} · d{{ def().hitDie }} {{ sg(n().mods.con) }} each</span>
          </dd>
          <dt>Exhaustion</dt>
          <dd>
            @if (game.edit()) { <input class="edit-num" type="number" min="0" max="5" [value]="s().exhaustion" aria-label="Exhaustion level" (change)="edit('exhaustion', $event)"> }
            @else { <span class="num">{{ s().exhaustion }}</span> }
            @if (s().exhaustion) { <span class="muted"> · {{ exhaustion() }}</span> }
          </dd>
          <dt>Speed</dt><dd><span class="num">{{ game.speed() }} ft</span>@if (game.speed() !== def().speed) {<span class="muted"> (base {{ def().speed }} ft)</span>}</dd>
          <dt>Initiative</dt><dd class="num">{{ sg(n().initiative) }}</dd>
          <dt>Senses</dt><dd>{{ def().senses }}</dd>
          <dt>Languages</dt><dd>{{ def().languages }}</dd>
          @if (def().houseRules.sanity && n().sanityMax !== null) { <dt>Sanity</dt><dd class="num">{{ s().sanity }} / {{ n().sanityMax }} <span class="muted">(house rule)</span></dd> }
        </dl>
        @if (game.edit()) { <p class="hint">Edit mode: these correct the numbers directly, without play rules.</p> }
      </section>
    </div>

    <div class="grid2">
      <section class="panel">
        <h3><fg-icon name="wand" s />Spellcasting</h3>
        <dl class="kv">
          <dt>Ability</dt><dd>{{ abilityName(def().spellcasting.ability) }}</dd>
          <dt>Save DC</dt><dd class="num">{{ n().spellDc }}</dd>
          <dt>Spell attack</dt><dd class="num">{{ sg(n().spellAttack) }}</dd>
          <dt>Slots</dt><dd class="num">{{ slotLine() }}</dd>
          <dt>{{ def().spellcasting.kind === 'prepared' ? 'Prepared' : 'Known' }}</dt><dd>{{ spellLine() }}</dd>
          <dt>Focus</dt><dd>{{ def().spellcasting.focusNote }}</dd>
        </dl>
      </section>
      <section class="panel">
        <h3><fg-icon name="check" s />Proficiencies</h3>
        <dl class="kv">
          @for (p of def().proficiencies; track p.label) { <dt>{{ p.label }}</dt><dd>{{ p.text }}</dd> }
        </dl>
        @if (n().tools.length) {
          <div class="sh-tools">
            @for (t of n().tools; track t.id) { <span class="tag" [title]="t.note ?? ''">{{ t.name }} <b class="num">{{ sg(t.bonus) }}</b>@if (t.expertise) {<i>◆</i>}</span> }
          </div>
        }
      </section>
    </div>

    <section class="panel">
      <h3 #features tabindex="-1"><fg-icon name="sparkle" s />Features and traits<span class="r muted">{{ def().features.length }}</span></h3>
      <div class="sh-feats">
        @for (f of def().features; track f.name) {
          <div class="feat"><b>{{ f.name }}<small>{{ f.source }}</small></b><p>{{ f.desc }}</p></div>
        }
      </div>
    </section>

    <div #story tabindex="-1" class="grid2" [hidden]="!def().personality && !def().backstory">
      @if (def().personality; as p) {
        <section class="panel">
          <h3><fg-icon name="user" s />Personality</h3>
          <dl class="kv sh-pers">
            <dt>Traits</dt><dd>{{ p.traits }}</dd>
            <dt>Ideal</dt><dd>{{ p.ideal }}</dd>
            <dt>Bond</dt><dd>{{ p.bond }}</dd>
            <dt>Flaw</dt><dd>{{ p.flaw }}</dd>
          </dl>
        </section>
      }
      @if (def().backstory; as text) {
        <section class="panel">
          <h3><fg-icon name="book" s />Backstory</h3>
          <p class="prose">{{ text }}</p>
        </section>
      }
    </div>

    <section class="panel">
      <h3 #tips tabindex="-1"><fg-icon name="info" s />Tips for playing {{ def().short }}</h3>
      <div class="sh-tips">
        @for (t of def().tips; track t.title) { <div><b>{{ t.title }}</b><p>{{ t.body }}</p></div> }
      </div>
    </section>

    <section class="panel">
      <h3><fg-icon name="scroll" s /><label for="fg-notes">Notes</label><span class="r muted sh-saved">{{ game.saveFailed() ? 'Export before closing' : 'Saved with this game' }}</span></h3>
      <textarea #notes id="fg-notes" class="ta sh-notes" rows="6" maxlength="20000" placeholder="NPC names, quest hooks, loot to sell, the thing the DM said not to forget…"
        [value]="s().notes" (input)="game.act({ type: 'setNotes', text: notes.value })"></textarea>
    </section>

    <section class="panel sh-camp">
      <h3><fg-icon name="pin" s />Campaign</h3>
      <div class="inline-form">
        <label class="fld sh-campfld">Campaign name
          <input #campaignName class="inp" type="text" maxlength="80" (keydown.escape)="campaignName.value = campaign()" [value]="campaign()" (change)="setCampaign($event)" (keydown.enter)="blur($event)">
        </label>
      </div>
      <div class="sh-reset">
        @if (confirming()) {
          <div class="notice bad" (keydown.escape)="confirming.set(false); back.set(true)">
            <span>Reset {{ def().short }} to a fresh, fully rested character? HP, slots, resources, hands and inventory go back to the start. The journal and notes stay, and undo is available.</span>
            <span class="row-btns x"><button class="btn danger" type="button" (click)="reset()">Reset</button><button class="btn ghost" type="button" fgFocus (click)="confirming.set(false); back.set(true)">Cancel</button></span>
          </div>
        } @else {
          <button class="btn danger" type="button" [fgFocus]="back()" (click)="back.set(false); confirming.set(true)"><fg-icon name="undo" s />Reset to a fresh character…</button>
        }
      </div>
    </section>
  `,
})
export class SheetScreen {
  protected readonly game = inject(Game);
  protected readonly checks = inject(CheckRolls);
  protected readonly def = this.game.def;
  protected readonly s = this.game.state;
  protected readonly n = this.game.n;
  protected readonly abilities = ABILITIES;
  protected readonly sg = signed;
  protected readonly confirming = signal(false);
  /** Cancel gives focus back to the button that asked. */
  protected readonly back = signal(false);

  protected readonly campaign = this.game.campaign;
  protected readonly acLine = computed(() => this.game.acParts().map((p, i) => `${i ? (p.value < 0 ? '− ' : '+ ') : ''}${i ? Math.abs(p.value) : p.value} ${p.label}`).join(' '));
  protected readonly exhaustion = computed(() => EXHAUSTION.slice(1, this.s().exhaustion + 1).join(' · '));
  protected readonly slotLine = computed(() => this.def().spellcasting.slots.map((max, i) => `${this.s().slots[i]}/${max}`).join(' · ') || 'None');
  protected readonly spellLine = computed(() => {
    const def = this.def();
    if (def.spellcasting.kind === 'known') return `${def.spells.filter(x => x.level > 0).length} spells, ${def.spells.filter(x => x.level === 0).length} cantrips`;
    const always = def.spells.filter(x => x.always).length;
    return `${this.s().prepared.length} of ${preparedLimit(def)}${always ? `, plus ${always} always prepared` : ''}`;
  });

  protected prof(a: Ability): boolean { return this.def().saveProf.includes(a); }
  protected short(a: Ability): string { return ABILITIES.find(x => x.id === a)?.short ?? a; }
  protected abilityName(a: Ability): string { return ABILITIES.find(x => x.id === a)?.name ?? a; }

  protected edit(field: 'hp' | 'temp' | 'hitDice' | 'exhaustion', e: Event): void {
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v)) this.game.act({ type: 'edit', field, value: v }, { quiet: true });
  }

  protected setCampaign(e: Event): void {
    const def = this.def();
    const value = (e.target as HTMLInputElement).value.trim().slice(0, 80) || def.campaign;
    const p = this.game.profiles()[this.game.activeId()] ?? { campaign: def.campaign, lastPlayed: null };
    if (this.game.nameTaken(def, value, this.game.activeId())) {
      (e.target as HTMLInputElement).value = p.campaign;
      this.game.toast('Another game already uses that name.', 'bad');
      return;
    }
    if (value !== p.campaign) { this.game.setProfile(this.game.activeId(), { ...p, campaign: value }); this.game.toast(`Campaign renamed to ${value}.`, 'info', false, 2400); }
  }

  protected blur(e: Event): void { (e.target as HTMLElement).blur(); }

  protected reset(): void {
    this.confirming.set(false);
    this.game.resetCharacter();
  }
}
