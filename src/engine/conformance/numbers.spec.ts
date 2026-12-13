/**
 * Rules conformance: derived numbers.
 *
 * Every expected value here is computed by hand from the 2014 rulebooks and the
 * build choices in the character files (scores, chosen proficiencies, gear):
 *
 * Artificer — Rock Gnome Artificer 7 (Artillerist), STR 8 DEX 14 CON 16 INT 19 WIS 10 CHA 8.
 *   Mods −1 +2 +3 +4 +0 −1. Proficiency +3 (PHB p.15, levels 5–8).
 * Bard — Half-Elf Bard 5 (Glamour), STR 8 DEX 15 CON 14 INT 10 WIS 12 CHA 19, Cloak of Protection.
 *   Mods −1 +2 +2 +0 +1 +4. Proficiency +3. Jack of All Trades +1 (floor(3/2)).
 */
import { Ability, mod, proficiency } from '../core';
import { ARTIFICER, BARD } from '../characters';
import { CharacterDef } from '../defs';
import { ac, acBreakdown, attackBonus, cannonMax, damageSpec, hpMax, moveLimit, nums, preparedLimit, speed, spell } from '../derive';
import { fresh } from '../state';
import { Sim } from '../testing/helpers';

const skill = (def: CharacterDef, name: string) => nums(def).skills.find(s => s.name === name)!.bonus;
const tool = (def: CharacterDef, id: string) => nums(def).tools.find(t => t.id === id)!.bonus;
const attack = (def: CharacterDef, id: string) => def.attacks.find(a => a.id === id)!;

describe('core tables', () => {
  it.each([
    [1, 2], [4, 2], [5, 3], [7, 3], [8, 3], [9, 4], [12, 4], [13, 5], [16, 5], [17, 6], [20, 6],
  ])('PHB p.15: proficiency bonus at character level %i is +%i', (level, bonus) => {
    expect(proficiency(level)).toBe(bonus);
  });

  it.each([
    [1, -5], [3, -4], [8, -1], [9, -1], [10, 0], [11, 0], [12, 1], [15, 2], [19, 4], [20, 5], [30, 10],
  ])('PHB p.13: ability score %i has modifier %i', (score, m) => {
    expect(mod(score)).toBe(m);
  });
});

describe('Artificer (Artificer 7) derived numbers', () => {
  const n = nums(ARTIFICER);

  it('PHB p.15: proficiency bonus +3 at level 7', () => expect(n.prof).toBe(3));

  it('PHB p.13: ability modifiers from STR 8 DEX 14 CON 16 INT 19 WIS 10 CHA 8', () => {
    expect(n.mods).toEqual({ str: -1, dex: 2, con: 3, int: 4, wis: 0, cha: -1 });
  });

  it.each<[Ability, number]>([
    ['str', -1], ['dex', 2], ['con', 6], ['int', 7], ['wis', 0], ['cha', -1],
  ])('TCoE p.12: Artificer saves are CON and INT — %s save %i', (ab, v) => {
    expect(n.saves[ab]).toBe(v);
  });

  it.each([
    ['Acrobatics', 2], ['Animal Handling', 0], ['Arcana', 7], ['Athletics', -1], ['Deception', -1], ['History', 7],
    ['Insight', 3], ['Intimidation', -1], ['Investigation', 7], ['Medicine', 0], ['Nature', 4], ['Perception', 3],
    ['Performance', -1], ['Persuasion', -1], ['Religion', 4], ['Sleight of Hand', 2], ['Stealth', 2], ['Survival', 0],
  ])('PHB p.174: %s = ability mod + proficiency if trained → %i', (name, v) => {
    expect(skill(ARTIFICER, name)).toBe(v);
  });

  it('no Jack of All Trades: untrained checks add nothing', () => expect(n.half).toBe(0));

  it.each([
    ['thieves', 8], ['tinkers', 10], ['smiths', 10], ['alchemists', 10], ['woodcarvers', 10],
  ])('TCoE p.13 Tool Expertise (Artificer 6): %s check doubles proficiency → %i', (id, v) => {
    expect(tool(ARTIFICER, id)).toBe(v);
  });

  it('PHB p.37 Artificer’s Lore: History on magic items adds twice proficiency instead of once → +10', () => {
    const lore = ARTIFICER.extraChecks.find(c => /Artificer/.test(c.label))!;
    expect(lore.ability).toBe('int');
    expect(n.mods[lore.ability] + lore.bonus).toBe(4 + 2 * 3);
  });

  it('PHB p.177: initiative is a DEX check → +2', () => expect(n.initiative).toBe(2));
  it('PHB p.175: passive Perception = 10 + Perception (+3) → 13', () => expect(n.passivePerception).toBe(13));
  it('PHB p.175: passive Investigation = 10 + Investigation (+7) → 17', () => expect(n.passiveInvestigation).toBe(17));
  it('PHB p.175: passive Insight = 10 + Insight (+3) → 13', () => expect(n.passiveInsight).toBe(13));
  it('PHB p.205: spell save DC = 8 + prof + INT → 15', () => expect(n.spellDc).toBe(15));
  it('PHB p.205: spell attack = prof + INT → +7', () => expect(n.spellAttack).toBe(7));

  it('PHB p.145 + TCoE Enhanced Defense: breastplate 14 + DEX (max 2) + 1 + shield 2 → AC 19 with the shield in hand', () => {
    expect(ac(ARTIFICER, fresh(ARTIFICER))).toBe(19);
  });

  it('AC 17 once the shield is set aside', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'stow', hand: 'left' });
    expect(ac(ARTIFICER, t.s)).toBe(17);
  });

  it('PHB p.144: medium armor caps the DEX bonus at +2 (DEX 18 still adds only +2)', () => {
    const nimble: CharacterDef = { ...ARTIFICER, scores: { ...ARTIFICER.scores, dex: 18 } };
    const s = fresh(nimble);
    s.hands.left = null;
    expect(ac(nimble, s)).toBe(17);
    expect(acBreakdown(nimble, s).find(p => p.label === 'DEX')!.value).toBe(2);
  });

  it('PHB p.275 Shield spell: +5 AC → 24 with the shield', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'cast', spell: 'Shield' });
    expect(ac(ARTIFICER, t.s)).toBe(24);
  });

  it('PHB p.37: rock gnome walking speed 25 ft', () => expect(speed(ARTIFICER, fresh(ARTIFICER))).toBe(25));

  it('PHB p.15 / TCoE p.12: HP max = 8 + CON at 1st, then 5 + CON per level → 11 + 6 × 8 = 59', () => {
    expect(hpMax(ARTIFICER, fresh(ARTIFICER))).toBe(8 + 3 + 6 * (5 + 3));
    expect(fresh(ARTIFICER).hp).toBe(59);
  });

  it('TCoE p.11 Artificer table: level 7 has four 1st- and three 2nd-level slots', () => {
    expect(ARTIFICER.spellcasting.slots).toEqual([4, 3]);
    expect(fresh(ARTIFICER).slots).toEqual([4, 3]);
  });

  it('TCoE p.13: prepare INT mod + half artificer level (rounded down) → 7 spells', () => {
    expect(preparedLimit(ARTIFICER)).toBe(4 + 3);
  });

  it('TCoE p.11: an Artificer knows 2 cantrips at level 7', () => {
    expect(ARTIFICER.spells.filter(s => s.level === 0)).toHaveLength(2);
  });

  it('TCoE p.17: Artillerist spells at 3rd and 5th level are always prepared', () => {
    const always = ARTIFICER.spells.filter(s => s.always).map(s => s.name).sort();
    expect(always).toEqual(['Scorching Ray', 'Shatter', 'Shield', 'Thunderwave']);
  });

  it('PHB p.242: Fire Bolt deals 2d10 at character level 5–10', () => {
    const rolls = spell(ARTIFICER, 'Fire Bolt')!.rolls!(0);
    expect(rolls.find(r => r.label === 'Damage')!.spec).toBe('2d10');
    expect(rolls.find(r => r.kind === 'attack')!.spec).toBe('d20+7');
  });

  it('TCoE p.18 Arcane Firearm: +1d8 to one damage roll of a spell cast through it', () => {
    expect(spell(ARTIFICER, 'Fire Bolt')!.rolls!(0).find(r => r.label === 'Damage + wand')!.spec).toBe('2d10+1d8');
    expect(ARTIFICER.arcaneFirearm!.die).toBe('1d8');
  });

  it('TCoE p.18 Eldritch Cannon: AC 18 and 5 × artificer level = 35 HP', () => {
    expect(ARTIFICER.cannon!.ac).toBe(18);
    expect(cannonMax(ARTIFICER)).toBe(35);
  });

  it('TCoE p.18 Eldritch Cannon: lasts 1 hour, activates within 60 ft, moves 15 ft', () => {
    expect(ARTIFICER.cannon!.durationSec).toBe(3600);
    expect(ARTIFICER.cannon!.rangeFt).toBe(60);
    expect(ARTIFICER.cannon!.moveFt).toBe(15);
  });

  it('TCoE p.18: Force Ballista uses the spell attack (+7) for 2d8 force', () => {
    const f = ARTIFICER.cannon!.forms.find(x => x.id === 'ballista')!;
    expect(f.rolls.map(r => r.spec)).toEqual(['d20+7', '2d8']);
  });

  it('TCoE p.18: Flamethrower is 2d8 fire against the spell save DC 15', () => {
    const f = ARTIFICER.cannon!.forms.find(x => x.id === 'flame')!;
    expect(f.rolls.map(r => r.spec)).toEqual(['2d8']);
    expect(f.desc).toMatch(/DC 15/);
  });

  it('TCoE p.18: Protector grants 1d8 + INT mod (+4) temporary HP', () => {
    const f = ARTIFICER.cannon!.forms.find(x => x.id === 'protector')!;
    expect(f.rolls[0].spec).toBe('1d8+4');
  });

  it('TCoE p.14 Flash of Genius: +INT mod (4), INT mod uses per long rest, 30 ft', () => {
    const r = ARTIFICER.resources.find(x => x.id === 'flash')!;
    expect(ARTIFICER.flashOfGenius).toEqual({ resource: 'flash', bonus: 4, rangeFt: 30 });
    expect(r.max).toBe(4);
    expect(r.recharge).toBe('long');
  });

  it('TCoE p.12 Magical Tinkering: up to INT mod (4) objects', () => expect(ARTIFICER.magicalTinkering!.max).toBe(4));

  it('PHB p.149: light crossbow uses DEX, proficient → +5 to hit, 1d8+2 piercing', () => {
    const a = attack(ARTIFICER, 'crossbow');
    expect(attackBonus(ARTIFICER, a)).toBe(5);
    expect(damageSpec(ARTIFICER, a)).toBe('1d8+2');
  });

  it('PHB p.196: a critical hit doubles the weapon dice, not the modifier → 2d8+2', () => {
    expect(damageSpec(ARTIFICER, attack(ARTIFICER, 'crossbow'), true)).toBe('2d8+2');
  });

  it('PHB p.147: an improvised weapon (not proficient) uses STR → −1 to hit, 1d4−1', () => {
    const a = attack(ARTIFICER, 'hammer');
    expect(attackBonus(ARTIFICER, a)).toBe(-1);
    expect(damageSpec(ARTIFICER, a)).toBe('1d4-1');
  });

  it('PHB p.195: unarmed strike is proficient (+3) with STR −1 → +2 to hit, 1 + STR = 0 damage', () => {
    const a = attack(ARTIFICER, 'unarmed');
    expect(attackBonus(ARTIFICER, a)).toBe(2);
    expect(damageSpec(ARTIFICER, a)).toBe('0');
    expect(damageSpec(ARTIFICER, a, true)).toBe('0');
  });

  it('not a sanity-track character (house rule is Bard’s only)', () => expect(n.sanityMax).toBeNull());
});

describe('Bard (Bard 5) derived numbers', () => {
  const n = nums(BARD);

  it('PHB p.15: proficiency bonus +3 at level 5', () => expect(n.prof).toBe(3));

  it('PHB p.13: ability modifiers from STR 8 DEX 15 CON 14 INT 10 WIS 12 CHA 19', () => {
    expect(n.mods).toEqual({ str: -1, dex: 2, con: 2, int: 0, wis: 1, cha: 4 });
  });

  it.each<[Ability, number]>([
    ['str', 0], ['dex', 6], ['con', 3], ['int', 1], ['wis', 2], ['cha', 8],
  ])('PHB p.52 + DMG p.159: DEX/CHA saves proficient, Cloak of Protection +1 to all — %s save %i', (ab, v) => {
    expect(n.saves[ab]).toBe(v);
  });

  it('PHB p.54: Jack of All Trades adds half proficiency (rounded down) → +1', () => expect(n.half).toBe(1));

  it.each([
    ['Acrobatics', 3], ['Animal Handling', 2], ['Arcana', 3], ['Athletics', 0], ['Deception', 7], ['History', 3],
    ['Insight', 4], ['Intimidation', 5], ['Investigation', 1], ['Medicine', 2], ['Nature', 1], ['Perception', 4],
    ['Performance', 5], ['Persuasion', 10], ['Religion', 1], ['Sleight of Hand', 3], ['Stealth', 8], ['Survival', 2],
  ])('PHB p.54: %s (JoAT +1 only when untrained, expertise doubles) → %i', (name, v) => {
    expect(skill(BARD, name)).toBe(v);
  });

  it('PHB p.54: JoAT is not added to a skill that already includes proficiency (Arcana +3, not +4)', () => {
    expect(skill(BARD, 'Arcana')).toBe(0 + 3);
  });

  it('PHB p.54: Expertise doubles proficiency (Persuasion 4 + 6 = +10)', () => expect(skill(BARD, 'Persuasion')).toBe(10));

  it('PHB p.54: JoAT applies to ability checks only, not saving throws (STR save 0 = −1 + cloak 1)', () => {
    expect(n.saves.str).toBe(-1 + 1);
  });

  it.each([['concertina', 7], ['lute', 7], ['flute', 7]])('PHB p.154: proficient instrument check %s = CHA + prof → %i', (id, v) => {
    expect(tool(BARD, id)).toBe(v);
  });

  it('PHB p.177 + Sage Advice: initiative is a DEX check, so JoAT applies → +3', () => expect(n.initiative).toBe(3));
  it('PHB p.175: passive Perception = 10 + 4 → 14', () => expect(n.passivePerception).toBe(14));
  it('PHB p.175: passive Investigation includes JoAT = 10 + 1 → 11', () => expect(n.passiveInvestigation).toBe(11));
  it('PHB p.175: passive Insight = 10 + 4 → 14', () => expect(n.passiveInsight).toBe(14));
  it('PHB p.53: spell save DC = 8 + prof + CHA → 15', () => expect(n.spellDc).toBe(15));
  it('PHB p.53: spell attack = prof + CHA → +7', () => expect(n.spellAttack).toBe(7));

  it('PHB p.145: studded leather 12 + full DEX 2 + Cloak of Protection 1 → AC 15', () => {
    expect(ac(BARD, fresh(BARD))).toBe(15);
  });

  it('PHB p.38: half-elf walking speed 30 ft', () => expect(speed(BARD, fresh(BARD))).toBe(30));

  it('PHB p.52: HP max = 8 + CON at 1st, then 5 + CON per level → 10 + 4 × 7 = 38', () => {
    expect(hpMax(BARD, fresh(BARD))).toBe(8 + 2 + 4 * (5 + 2));
  });

  it('PHB p.53 Bard table: level 5 slots 4 / 3 / 2', () => {
    expect(BARD.spellcasting.slots).toEqual([4, 3, 2]);
    expect(fresh(BARD).slots).toEqual([4, 3, 2]);
  });

  it('PHB p.53 Bard table: level 5 knows 3 cantrips and 8 spells', () => {
    expect(BARD.spells.filter(s => s.level === 0)).toHaveLength(3);
    expect(BARD.spells.filter(s => s.level > 0)).toHaveLength(8);
  });

  it('PHB p.285: Vicious Mockery deals 2d4 at character level 5–10', () => {
    expect(spell(BARD, 'Vicious Mockery')!.rolls!(0)[0].spec).toBe('2d4');
  });

  it('PHB p.234 + p.54: Dispel Magic’s check is a CHA ability check, so JoAT applies → d20+5', () => {
    expect(spell(BARD, 'Dispel Magic')!.rolls!(3)[0].spec).toBe('d20+5');
  });

  it('PHB p.53–54: Bardic Inspiration is a d8 at level 5, CHA mod (4) uses, recharging on a short rest (Font of Inspiration)', () => {
    const r = BARD.resources.find(x => x.id === 'inspiration')!;
    expect(r.die).toBe('d8');
    expect(r.max).toBe(4);
    expect(r.recharge).toBe('short');
  });

  it('XGtE p.14 Mantle of Inspiration: 8 temp HP at bard level 5, up to CHA mod (4) creatures', () => {
    expect(BARD.mantle).toEqual({ resource: 'inspiration', temp: 8, targets: 4 });
  });

  it('XGtE p.14 Enthralling Performance: once per short or long rest', () => {
    const r = BARD.resources.find(x => x.id === 'enthral')!;
    expect(r.max).toBe(1);
    expect(r.recharge).toBe('short');
  });

  it('PHB p.54: Song of Rest is a d6 at bard levels 2–8', () => expect(BARD.songOfRest).toBe('d6'));

  it('house rule: sanity track starts at 5 + WIS mod → 6', () => expect(n.sanityMax).toBe(6));

  it.each([
    ['rapier', 5, '1d8+2'], ['hand-crossbow', 5, '1d6+2'], ['dagger', 5, '1d4+2'],
  ])('PHB p.147–149: %s uses DEX (finesse/ranged), proficient → +%i, %s', (id, hit, dmg) => {
    const a = attack(BARD, id);
    expect(attackBonus(BARD, a)).toBe(hit);
    expect(damageSpec(BARD, a)).toBe(dmg);
  });

  it('PHB p.195: unarmed strike +2 to hit (−1 + 3), 1 + STR = 0 damage', () => {
    const a = attack(BARD, 'unarmed');
    expect(attackBonus(BARD, a)).toBe(2);
    expect(damageSpec(BARD, a)).toBe('0');
  });

  it('DMG p.188: potion of healing restores 2d4 + 2', () => {
    const u = BARD.resources.find(r => r.id === 'potion')!.uses[0];
    expect(u.roll).toBe('2d4+2');
    expect(u.time).toBe('action');
  });

  it('PHB p.191: Dash doubles movement for the turn (30 → 60)', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'combatAction', kind: 'dash' });
    expect(moveLimit(BARD, t.s)).toBe(60);
  });
});
