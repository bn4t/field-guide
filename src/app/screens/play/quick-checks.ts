import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CheckRolls, skillCheck } from '../../game/check-rolls';
import { Game } from '../../game/game';
import { Icon, sg } from '../../ui/ui';

/** The same rolls, effects and follow-ups as Checks & saves, kept within the scene. */
@Component({
  selector: 'fg-quick-checks',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `
    <div class="sl">Quick checks
      <span class="sl-r">
        @if (editing()) {
          <button type="button" (click)="save(defaults())">Reset</button>
        }
        <button type="button" [attr.aria-expanded]="editing()" (click)="editing.set(!editing())">{{ editing() ? 'Done' : 'Customize' }}</button>
        <button type="button" (click)="game.go('checks')">All checks &amp; saves</button>
      </span>
    </div>
    <div class="skill-strip" role="group" aria-label="Quick skill checks">
      @for (skill of chosen(); track $index; let i = $index) {
        @if (editing()) {
          <select class="inp" [attr.aria-label]="'Quick skill ' + (i + 1)" (change)="choose(i, $any($event.target).value)">
            @for (opt of skills(); track opt.name) {
              <option [value]="opt.name" [selected]="opt.name === skill.name">{{ opt.name }} {{ sg(opt.bonus) }}</option>
            }
          </select>
        } @else {
          <button type="button" [class.active]="current()?.check?.key === skill.key"
            [attr.aria-label]="'Roll ' + skill.name + ' ' + sg(skill.bonus) + ', passive ' + skill.passive"
            [title]="skill.title + ' · ' + skill.ability.toUpperCase() + ' · ' + game.d20Spec(skill.bonus, rolls.advice())"
            (click)="rolls.roll(skill)">
            <b>{{ skill.name }}</b>
            <span><strong>{{ sg(skill.bonus) }}</strong> Passive {{ skill.passive }}</span>
          </button>
        }
      }
    </div>
    @if (editing()) {
      <p class="hint">Pick five skills for this game. Choosing a skill already here swaps their positions.</p>
    } @else {
      @if (effects()) { <p class="skill-effects"><fg-icon name="info" s />{{ effects() }}</p> }
      @if (current(); as result) {
        <div class="skill-total">
          <strong class="num">{{ rolls.total() }}</strong>
          <div role="status"><b>{{ result.check.label }}<span class="sr"> {{ rolls.total() }}</span></b>
            <small>{{ rolls.breakdown() }}</small>
          </div>
          <button type="button" class="btn" title="Add a d4 from an ally, such as Guidance" (click)="rolls.addDie(4)">+d4</button>
          @if (rolls.flash(); as f) {
            @if (rolls.canUndoFlash()) {
              <button class="btn" type="button" (click)="rolls.undoFlash()">Undo Flash</button>
            } @else if (!rolls.flashed() && f.left && f.reaction) {
              <button class="btn" type="button" [title]="'Use Flash of Genius · ' + f.left + ' left'" (click)="rolls.applyFlash()">Flash {{ sg(f.bonus) }} → {{ rolls.total() + f.bonus }}</button>
            }
          }
          <button type="button" class="link" title="Other bonuses and adjustments" (click)="game.go('checks')">More</button>
          <button type="button" class="ib" aria-label="Clear last check" (click)="rolls.clear()"><fg-icon name="x" s /></button>
        </div>
      }
    }
  `,
})
export class QuickChecks {
  protected readonly game = inject(Game);
  protected readonly rolls = inject(CheckRolls);
  protected readonly sg = sg;
  protected readonly editing = signal(false);
  protected readonly skills = computed(() => this.game.n().skills.map(s => ({
    ...skillCheck(s, this.game.n().half), passive: 10 + s.bonus + this.rolls.passiveAdjustment(),
  })));
  protected readonly defaults = computed(() => [
    'Perception', 'Investigation', 'Insight', 'Stealth', this.game.def().id === 'bard' ? 'Persuasion' : 'Arcana',
  ]);
  protected readonly chosen = computed(() => {
    const pinned = this.game.profiles()[this.game.activeId()]?.quickSkills ?? [];
    const names = new Set([...pinned, ...this.defaults()]);
    const skills = this.skills();
    return [...names].flatMap(n => skills.filter(s => s.name === n)).slice(0, 5);
  });
  protected readonly current = computed(() => {
    const result = this.rolls.cur();
    return result?.check.key.startsWith('skill:') ? result : null;
  });
  protected readonly effects = computed(() => {
    const a = this.rolls.advice();
    const mode = a.mode === 'normal' ? '' : a.mode === 'advantage'
      ? 'Advantage · ' + a.advantage.join(', ') : 'Disadvantage · ' + a.disadvantage.join(', ');
    const bonuses = a.bonuses.map(b => b.label + ' ' + b.add);
    return [mode, ...bonuses, ...a.autoFail].filter(Boolean).join(' · ');
  });

  protected choose(i: number, name: string): void {
    const names = this.chosen().map(s => s.name);
    const other = names.indexOf(name);
    if (other >= 0) names[other] = names[i];
    names[i] = name;
    this.save(names);
  }

  protected save(quickSkills: string[]): void {
    const id = this.game.activeId();
    this.game.setProfile(id, { ...this.game.profiles()[id], quickSkills });
  }
}
