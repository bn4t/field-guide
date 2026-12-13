/**
 * Rules conformance: the structured rules data the UI reads instead of
 * parsing rules text, and the derive helpers built on it.
 */
import { DAY, HOUR, MINUTE } from '../core';
import { ARTIFICER, BARD } from '../characters';
import { CharacterDef } from '../defs';
import { concRisk, firearmDie, handItems, longRestIn, nums, prepareWindowOpen, spell, stabilizeKit } from '../derive';
import { CharacterState } from '../state';
import { Sim } from '../testing/helpers';

const DAMAGE_TYPES = ['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'];
const ALL = [ARTIFICER, BARD];

const concOn = (s: CharacterState, name: string): CharacterState => ({
  ...s, conc: { spell: name, slot: 2, startedAt: s.clock.now, endsAt: s.clock.now + MINUTE, target: null },
});

describe('character data is tagged, not left to rules text', () => {
  it.each(ALL.map(d => [d.short, d] as const))('%s: every damage roll names a damage type', (_, def: CharacterDef) => {
    for (const sp of def.spells) for (const r of sp.rolls?.(Math.max(1, sp.level)) ?? []) {
      if (r.kind === 'damage') expect(DAMAGE_TYPES, `${sp.name} · ${r.label}`).toContain(r.damageType);
    }
    for (const f of def.cannon?.forms ?? []) for (const r of f.rolls) {
      if (r.kind === 'damage') expect(DAMAGE_TYPES, `${f.name} · ${r.label}`).toContain(r.damageType);
    }
  });

  it.each(ALL.map(d => [d.short, d] as const))('%s: Arcane Firearm roll variants exist only on firearm spells', (_, def: CharacterDef) => {
    for (const sp of def.spells) {
      const variants = (sp.rolls?.(Math.max(1, sp.level)) ?? []).filter(r => r.firearm);
      if (!sp.firearm || !def.arcaneFirearm) expect(variants, sp.name).toEqual([]);
      else expect(variants.length, sp.name).toBeGreaterThan(0);
    }
  });

  it.each(ALL.map(d => [d.short, d] as const))('%s: every spell says what it is for', (_, def: CharacterDef) => {
    for (const sp of def.spells) expect(['attack', 'control', 'heal', 'buff', 'defense', 'utility'], sp.name).toContain(sp.use);
    // Reaction spells protect; they never count as something to do on your own turn.
    for (const sp of def.spells.filter(s => s.time === 'reaction')) expect(sp.use, sp.name).toBe('defense');
  });

  it('PHB p.195: an opportunity attack is a melee attack — only weapons that reach 5 ft can make one', () => {
    const melee = (def: CharacterDef) => def.attacks.filter(a => a.melee).map(a => a.id);
    expect(melee(ARTIFICER)).toEqual(['hammer', 'unarmed']);
    expect(melee(BARD)).toEqual(['rapier', 'dagger', 'unarmed']);
    for (const def of ALL) for (const a of def.attacks) if (a.ammo) expect(a.melee, a.name).toBe(false);
  });

  it('TCoE p.18: Mending’s repair roll heals the cannon, nothing else does', () => {
    const tagged = ARTIFICER.spells.flatMap(sp => (sp.rolls?.(Math.max(1, sp.level)) ?? []).filter(r => r.cannon).map(r => `${sp.name}: ${r.label}`));
    expect(tagged).toEqual(['Mending: Cannon repair']);
    for (const sp of BARD.spells) expect((sp.rolls?.(Math.max(1, sp.level)) ?? []).some(r => r.cannon)).toBe(false);
  });

  it('PHB p.255: Lesser Restoration ends blinded, deafened, paralyzed or poisoned', () => {
    for (const def of ALL) expect(spell(def, 'Lesser Restoration')!.cures).toEqual(['blinded', 'deafened', 'paralyzed', 'poisoned']);
  });

  it('PHB p.282 / TCoE p.18: Thunderwave pushes 10 ft, the Force Ballista 5 ft', () => {
    expect(spell(ARTIFICER, 'Thunderwave')!.push).toBe(10);
    expect(ARTIFICER.cannon!.forms.find(f => f.id === 'ballista')!.push).toBe(5);
  });

  it('DMG p.188: a potion of healing restores hit points; PHB p.151: the healer’s kit stabilises', () => {
    expect(BARD.resources.find(r => r.id === 'potion')!.uses[0].heals).toBe(true);
    expect(stabilizeKit(BARD)?.id).toBe('kit');
    expect(stabilizeKit(ARTIFICER)).toBeUndefined();
  });
});

describe('plain ability checks', () => {
  it('PHB p.54: Jack of All Trades adds +1 to every plain ability check (Bard)', () => {
    expect(nums(BARD).checks).toEqual({ str: 0, dex: 3, con: 3, int: 1, wis: 2, cha: 5 });
  });
  it('without it a plain check is just the modifier (Artificer)', () => {
    expect(nums(ARTIFICER).checks).toEqual({ str: -1, dex: 2, con: 3, int: 4, wis: 0, cha: -1 });
  });
});

describe('prepare window and the 24-hour long-rest rule', () => {
  it('PHB p.79: prepared spells change for the hour after a long rest ends, not before one, not in combat', () => {
    const t = new Sim(ARTIFICER);
    expect(prepareWindowOpen(t.s)).toBe(false);
    t.do({ type: 'longRest' });
    expect(prepareWindowOpen(t.s)).toBe(true);
    t.do({ type: 'advance', seconds: HOUR });
    expect(prepareWindowOpen(t.s)).toBe(true);
    t.do({ type: 'advance', seconds: 1 });
    expect(prepareWindowOpen(t.s)).toBe(false);
    expect(t.refuse({ type: 'togglePrepared', spell: 'Grease' })).toMatch(/finish a long rest/);
  });

  it('the engine refuses inside combat even within the hour', () => {
    const t = new Sim(ARTIFICER);
    t.do({ type: 'longRest' });
    t.do({ type: 'startCombat' });
    expect(prepareWindowOpen(t.s)).toBe(false);
    expect(t.refuse({ type: 'togglePrepared', spell: 'Grease' })).toMatch(/not during combat/);
  });

  it('PHB p.186: the next long rest can start 24 hours after the last one started', () => {
    const t = new Sim(BARD);
    expect(longRestIn(t.s)).toBe(0);
    t.do({ type: 'longRest' });
    expect(longRestIn(t.s)).toBe(DAY - 8 * HOUR);
    const err = t.refuse({ type: 'longRest' });
    expect(err).toMatch(/started 8 h ago/);
    expect(err).toMatch(/next can start in 16 h\./);
    t.do({ type: 'advance', seconds: 16 * HOUR });
    expect(longRestIn(t.s)).toBe(0);
    t.do({ type: 'longRest' });
  });
});

describe('concentration risks from your own actions', () => {
  it('a push can move creatures out of Web (Thunderwave, the Force Ballista)', () => {
    const s = concOn(new Sim(ARTIFICER).s, 'Web');
    expect(concRisk(ARTIFICER, s, { push: 10, damaging: true })).toBe('Can push creatures out of your Web');
    expect(concRisk(ARTIFICER, s, { damaging: true })).toBeNull();
  });

  it('damage ends Hypnotic Pattern on a creature and gives a new save against Hideous Laughter', () => {
    const s = new Sim(BARD).s;
    expect(concRisk(BARD, concOn(s, 'Hypnotic Pattern'), { damaging: true })).toBe('Damage can free creatures from your Hypnotic Pattern');
    expect(concRisk(BARD, concOn(s, 'Tasha’s Hideous Laughter'), { damaging: true })).toMatch(/Hideous Laughter/);
    expect(concRisk(BARD, concOn(s, 'Hypnotic Pattern'), { damaging: false })).toBeNull();
    expect(concRisk(BARD, concOn(s, 'Heroism'), { damaging: true })).toBeNull();
  });

  it('nothing to warn about with no concentration or a readied spell', () => {
    const s = new Sim(BARD).s;
    expect(concRisk(BARD, s, { damaging: true })).toBeNull();
    const readied = concOn(s, 'Hypnotic Pattern');
    expect(concRisk(BARD, { ...readied, conc: { ...readied.conc!, readied: true } }, { damaging: true })).toBeNull();
  });
});

describe('Arcane Firearm die', () => {
  it('TCoE p.18: +1d8 on a firearm spell only while the wand is in hand', () => {
    const t = new Sim(ARTIFICER);
    const bolt = spell(ARTIFICER, 'Fire Bolt')!;
    expect(firearmDie(ARTIFICER, t.s, bolt)).toBe('1d8');
    expect(firearmDie(ARTIFICER, t.s, spell(ARTIFICER, 'Cure Wounds')!)).toBeNull();
    t.do({ type: 'stow', hand: 'right', via: 'free' });
    expect(firearmDie(ARTIFICER, t.s, bolt)).toBeNull();
  });
});

describe('reaction label', () => {
  it('records what the reaction went on, and clears it when the reaction comes back', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'endTurn' });
    t.do({ type: 'attack', attack: 'rapier', opportunity: true });
    expect(t.s.combat!.lastReaction).toBe('Opportunity attack: Rapier');
    t.do({ type: 'startTurn' });
    expect(t.s.combat!.reaction).toBe(false);
    expect(t.s.combat!.lastReaction).toBeNull();
  });

  it('a manual correction clears the label too', () => {
    const t = new Sim(BARD).fight();
    t.do({ type: 'useTurn', kind: 'reaction', label: 'Something else' });
    expect(t.s.combat!.lastReaction).toBe('Something else');
    t.do({ type: 'editTurn', field: 'reaction', used: false });
    expect(t.s.combat!.lastReaction).toBeNull();
  });

  it('PHB p.195: a hand crossbow can’t make an opportunity attack', () => {
    const t = new Sim(BARD);
    t.do({ type: 'stow', hand: 'right' });
    t.do({ type: 'equip', hand: 'left', item: 'hand-crossbow' });
    t.fight().do({ type: 'endTurn' });
    expect(t.refuse({ type: 'attack', attack: 'hand-crossbow', opportunity: true })).toMatch(/melee attack/);
  });
});

describe('hand items from the inventory', () => {
  it('an inventory entry named like a defined hand item isn’t listed twice', () => {
    const s = new Sim(BARD).s;
    const extra = { ...s, inventory: [...s.inventory, { id: 'x-rapier', name: 'Rapier', quantity: 1, notes: '' }] };
    expect(handItems(BARD, extra).filter(h => h.label.toLowerCase() === 'rapier')).toHaveLength(1);
  });
});
