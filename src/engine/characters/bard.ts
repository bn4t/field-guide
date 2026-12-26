/**
 * Demo Bard — Half-Elf Bard 5 (College of Glamour).
 * 2014 rules: PHB + Xanathar's Guide to Everything.
 *
 * Standard array 15 14 13 12 10 8 → CHA 15 +2 (half-elf), DEX 14 +1, CON 13 +1;
 * level-4 ASI CHA +2. STR 8 · DEX 15 · CON 14 · INT 10 · WIS 12 · CHA 19.
 * HP: 8 + 2 at 1st, then 4 × (5 + 2) = 38. AC: studded leather 12 + DEX 2 + Cloak 1 = 15.
 */
import { HOUR, MINUTE } from '../core';
import { CharacterDef, SpellDef } from '../defs';

const LEVEL = 5;
const CHA = 4;
const PROF = 3;
const DC = 8 + PROF + CHA; // 15
const ATK = PROF + CHA; // +7
const JOAT = Math.floor(PROF / 2); // 1

const spells: SpellDef[] = [
  {
    id: 'vicious-mockery', use: 'attack', name: 'Vicious Mockery', level: 0, school: 'Enchantment', time: 'action', range: '60 ft', components: 'V', duration: 'Instantaneous',
    save: 'wis', featured: true,
    summary: `DC ${DC} WIS → 2d4 psychic and disadvantage on its next attack`,
    desc: `One creature you can see within range, and that can hear you (it needn’t understand you), makes a DC ${DC} Wisdom save. On a failure it takes 2d4 psychic damage and has disadvantage on the next attack roll it makes before the end of its next turn.`,
    rolls: () => [{ label: 'Damage', spec: '2d4', kind: 'damage', damageType: 'psychic' }],
  },
  {
    id: 'minor-illusion', use: 'utility', name: 'Minor Illusion', level: 0, school: 'Illusion', time: 'action', range: '30 ft', components: 'S, M (a bit of fleece)', duration: '1 minute',
    effect: { name: 'Minor Illusion', durationSec: MINUTE },
    summary: `Sound or image in a 5-ft cube · Investigation DC ${DC} to see through`,
    desc: `A sound or an image of an object no larger than a 5-ft cube, for 1 minute. A creature that uses its action to examine it can tell it’s an illusion with an Intelligence (Investigation) check against DC ${DC}. Physical interaction reveals an image as an illusion.`,
  },
  {
    id: 'prestidigitation', use: 'utility', name: 'Prestidigitation', level: 0, school: 'Transmutation', time: 'action', range: '10 ft', components: 'V, S', duration: 'Up to 1 hour',
    summary: 'A harmless sensory trick · up to three non-instant effects at once',
    desc: 'A minor magical trick: harmless sparks, a puff of wind or faint music; light or snuff a candle; clean or soil a small object; chill, warm or flavour food; a small mark or symbol for an hour; a trinket or illusory image that fits in your hand until the end of your next turn. Up to three non-instantaneous effects at once.',
  },
  {
    id: 'healing-word', use: 'heal', name: 'Healing Word', level: 1, school: 'Evocation', time: 'bonus', range: '60 ft', components: 'V', duration: 'Instantaneous',
    targets: 'self-or-other', featured: true,
    summary: `Bonus action · heal 1d4 + ${CHA} at 60 ft`,
    desc: 'A creature you can see within range regains 1d4 + your spellcasting modifier hit points. No effect on undead or constructs. After casting it, the only other spell you can cast this turn is a cantrip with a casting time of one action.',
    upcast: '+1d4 per slot level above 1st.',
    rolls: slot => [{ label: 'Healing', spec: `${slot}d4+${CHA}`, kind: 'heal' }],
  },
  {
    id: 'heroism', use: 'buff', name: 'Heroism', level: 1, school: 'Enchantment', time: 'action', range: 'Touch', components: 'V, S', duration: 'Concentration, up to 1 minute',
    durationSec: MINUTE, conc: true, targets: 'self-or-other', selfTempEachTurn: CHA,
    summary: `Immune to frightened · ${CHA} temp HP at the start of each of its turns`,
    desc: `A willing creature you touch is imbued with bravery: immune to being frightened, and it gains ${CHA} temporary hit points at the start of each of its turns. When the spell ends it loses any remaining temporary hit points from this spell.`,
    upcast: 'One more creature per slot level above 1st.',
  },
  {
    id: 'hideous-laughter', use: 'control', name: 'Tasha’s Hideous Laughter', level: 1, school: 'Enchantment', time: 'action', range: '30 ft', components: 'V, S, M (tiny tarts and a feather)', duration: 'Concentration, up to 1 minute',
    durationSec: MINUTE, conc: true, save: 'wis', featured: true, damageEnds: 'save',
    summary: `DC ${DC} WIS or prone and incapacitated · repeats its save`,
    desc: `A creature of your choice that you can see makes a DC ${DC} Wisdom save or falls prone, becoming incapacitated and unable to stand up. A creature with Intelligence 4 or less isn’t affected. At the end of each of its turns, and each time it takes damage, it repeats the save — with advantage if damage triggered it. On a success the spell ends.`,
  },
  {
    id: 'lesser-restoration', use: 'heal', name: 'Lesser Restoration', level: 2, school: 'Abjuration', time: 'action', range: 'Touch', components: 'V, S', duration: 'Instantaneous',
    targets: 'self-or-other', cures: ['blinded', 'deafened', 'paralyzed', 'poisoned'],
    summary: 'End one disease or blinded, deafened, paralyzed or poisoned',
    desc: 'Touch a creature to end either one disease or one condition afflicting it: blinded, deafened, paralyzed or poisoned. It doesn’t restore hit points.',
  },
  {
    id: 'invisibility', use: 'buff', name: 'Invisibility', level: 2, school: 'Illusion', time: 'action', range: 'Touch', components: 'V, S, M (an eyelash in gum arabic)', duration: 'Concentration, up to 1 hour',
    durationSec: HOUR, conc: true, targets: 'self-or-other', selfInvisible: true,
    summary: 'Invisible up to 1 hour · ends when the target attacks or casts a spell',
    desc: 'A creature you touch becomes invisible until the spell ends. Anything it is wearing or carrying is invisible as long as it is on its person. The spell ends for a target that attacks or casts a spell.',
    upcast: 'One more creature per slot level above 2nd.',
  },
  {
    id: 'shatter', use: 'attack', name: 'Shatter', level: 2, school: 'Evocation', time: 'action', range: '60 ft', components: 'V, S, M (a chip of mica)', duration: 'Instantaneous',
    save: 'con',
    summary: `DC ${DC} CON → 3d8 thunder, half on a save`,
    desc: `A painfully loud ringing in a 10-ft-radius sphere. Each creature there makes a DC ${DC} Constitution save: 3d8 thunder damage on a failure, half on a success. Creatures made of inorganic material such as stone, crystal or metal have disadvantage. Nonmagical objects that aren’t worn or carried also take the damage.`,
    upcast: '+1d8 per slot level above 2nd.',
    rolls: slot => [{ label: 'Damage', spec: `${slot + 1}d8`, kind: 'damage', damageType: 'thunder' }],
  },
  {
    id: 'hypnotic-pattern', use: 'control', name: 'Hypnotic Pattern', level: 3, school: 'Illusion', time: 'action', range: '120 ft', components: 'S, M (a glowing stick of incense or a crystal vial of phosphorescent material)', duration: 'Concentration, up to 1 minute',
    durationSec: MINUTE, conc: true, save: 'wis', featured: true, damageEnds: 'ends',
    summary: `30-ft cube · DC ${DC} WIS or charmed, incapacitated, speed 0`,
    desc: `A twisting pattern of colours in a 30-ft cube. Each creature in the area that sees it makes a DC ${DC} Wisdom save or is charmed for the duration: incapacitated with a speed of 0. It ends for a creature that takes damage or when someone uses an action to shake it awake. No verbal component — your concertina can stand in for the material component.`,
  },
  {
    id: 'dispel-magic', use: 'utility', name: 'Dispel Magic', level: 3, school: 'Abjuration', time: 'action', range: '120 ft', components: 'V, S', duration: 'Instantaneous',
    summary: `Ends spells of 3rd level or lower · check d20+${CHA + JOAT} vs DC 10 + level for higher`,
    desc: `Choose one creature, object or magical effect within range. Any spell of 3rd level or lower on the target ends. For each spell of 4th level or higher, make an ability check with your spellcasting ability (+${CHA}, plus Jack of All Trades +${JOAT}) against DC 10 + the spell’s level; on a success it ends.`,
    upcast: 'Automatically ends spells of a level up to the slot used.',
    rolls: () => [{ label: 'Ability check vs DC 10 + spell level', spec: `d20+${CHA + JOAT}`, kind: 'check' }],
  },
];

export const BARD: CharacterDef = {
  id: 'bard',
  name: 'Demo Bard',
  short: 'Bard',
  campaign: 'Demo campaign',
  accent: { dark: '#ef94bb', light: '#b5487a', ink: '#3a0f22' },
  banner: { src: 'art/moonbridge.webp', alt: 'An arched bridge crossing a lavender valley at dusk' },
  portrait: { src: 'art/bard.svg', alt: 'Bard class icon' },
  race: 'Half-Elf',
  size: 'Medium',
  className: 'Bard',
  subclass: 'College of Glamour',
  background: 'Sage',
  alignment: 'Chaotic Good',
  level: LEVEL,
  scores: { str: 8, dex: 15, con: 14, int: 10, wis: 12, cha: 19 },
  saveProf: ['dex', 'cha'],
  saveBonus: 1,
  saveBonusItem: 'gear-cloak',
  saveAdvantages: [{ vs: 'charmed', source: 'Fey Ancestry' }],
  immuneToMagicalSleep: true,
  saveNotes: ['Cloak of Protection: +1 to every save (included).', 'Fey Ancestry: advantage on saves against being charmed; magic can’t put you to sleep.'],
  skills: { Arcana: 1, Deception: 1, History: 1, Insight: 1, Perception: 1, Persuasion: 2, Stealth: 2 },
  tools: [
    { id: 'concertina', name: 'Concertina', ability: 'cha', expertise: false, note: 'Performance with the instrument' },
    { id: 'lute', name: 'Lute', ability: 'cha', expertise: false },
    { id: 'flute', name: 'Flute', ability: 'cha', expertise: false },
  ],
  extraChecks: [],
  jackOfAllTrades: true,
  hpMax: 38,
  hitDie: 8,
  armor: { name: 'Studded leather', base: 12, dexCap: null, bonus: 0, inventoryId: 'gear-armor' },
  acItems: [{ label: 'Cloak of Protection', value: 1, inventoryId: 'gear-cloak' }],
  speed: 30,
  senses: 'Darkvision 60 ft',
  languages: 'Common, Elvish, Sylvan, Dwarvish, Undercommon',
  spellcasting: { ability: 'cha', kind: 'known', slots: [4, 3, 2], focusRequired: false, focusFrom: ['instrument'], ritual: true, focusNote: 'A musical instrument is your spellcasting focus.' },
  spells,
  defaultPrepared: [],
  resources: [
    {
      id: 'inspiration', name: 'Bardic Inspiration', short: 'Bardic Inspiration', max: CHA, recharge: 'short', die: 'd8',
      desc: 'Bonus action: a creature other than you within 60 ft that can hear you gains a d8. Within 10 minutes it can add the die to one ability check, attack roll or saving throw after seeing the roll but before the DM says the result. A creature can hold only one die at a time. Font of Inspiration: all uses return on a short or long rest.',
      uses: [
        { id: 'give', label: 'Give inspiration', time: 'bonus', otherOnly: true, onePerTarget: true, effect: { name: 'Bardic Inspiration d8', durationSec: 10 * MINUTE, target: true }, note: 'Bonus action: an ally within 60 ft who can hear you holds a d8 for 10 minutes and adds it to a check, attack or save after seeing the roll.' },
        { id: 'mantle', label: 'Mantle of Inspiration', time: 'bonus', note: `Bonus action: up to ${CHA} creatures within 60 ft that you can see and that can see you gain 8 temporary HP, and each can immediately use its reaction to move up to its speed without provoking opportunity attacks.` },
      ],
    },
    {
      id: 'enthral', name: 'Enthralling Performance', short: 'Enthralling Performance', max: 1, recharge: 'short',
      desc: `Perform for at least 1 minute. Up to ${CHA} humanoids within 60 ft that watched and listened to all of it make a DC ${DC} Wisdom save or are charmed by you for 1 hour: they idolise you, speak glowingly of you and hinder those who oppose you, avoiding violence unless already inclined to fight for you. It ends early if a target takes damage, you attack it, or it witnesses you attacking or damaging its allies. A target that succeeds has no hint you tried. Once per short or long rest.`,
      uses: [{ id: 'perform', label: 'Begin the performance', time: 'minute', seconds: MINUTE, effect: { name: 'Enthralling Performance (charmed audience)', durationSec: HOUR }, note: `After 1 minute of performing: up to ${CHA} humanoids within 60 ft make a DC ${DC} WIS save or are charmed for 1 hour.` }],
    },
    {
      id: 'potion', name: 'Potions of healing', short: 'potions', max: 4, recharge: 'never',
      desc: 'Action to drink one or administer it to a creature within reach, including an ally at 0 HP. It restores 2d4 + 2 hit points.',
      uses: [{ id: 'drink', label: 'Use a potion', time: 'action', roll: '2d4+2', heals: true, note: 'Action: the drinker regains 2d4 + 2 HP. If it’s you, apply the total with Heal.' }],
    },
    {
      id: 'bolts', name: 'Crossbow bolts', short: 'bolts', max: 20, recharge: 'never', ammo: true,
      desc: 'Each hand crossbow attack spends one. After the fight, a minute of searching recovers half of those fired. 1 gp buys 20.',
      uses: [],
    },
    {
      id: 'kit', name: 'Healer’s kit', short: 'healer’s kit uses', max: 10, recharge: 'never', stabilizes: true,
      desc: 'Action: spend one use to stabilise a creature at 0 HP without a Medicine check. It doesn’t restore hit points.',
      uses: [{ id: 'stabilize', label: 'Stabilise an ally', time: 'action', note: 'Action: the creature is stable at 0 HP, stops making death saves and wakes with 1 HP after 1d4 hours.' }],
    },
  ],
  attacks: [
    { id: 'rapier', name: 'Rapier', ability: 'dex', proficient: true, die: '1d8', damageType: 'piercing', range: '5 ft', melee: true, note: 'Finesse', requires: 'rapier', properties: ['finesse'] },
    { id: 'hand-crossbow', name: 'Hand crossbow', ability: 'dex', proficient: true, die: '1d6', damageType: 'piercing', range: '30/120 ft', melee: false, note: 'Light, loading: one shot per action. Disadvantage beyond 30 ft or with a hostile creature within 5 ft.', ammo: 'bolts', requires: 'hand-crossbow', properties: ['ammunition', 'light', 'loading', 'range'] },
    { id: 'dagger', name: 'Dagger', ability: 'dex', proficient: true, die: '1d4', damageType: 'piercing', range: '5 ft or 20/60 ft thrown', melee: true, note: 'Finesse, light, thrown', requires: 'dagger', properties: ['finesse', 'light', 'thrown'] },
    { id: 'unarmed', name: 'Unarmed strike', ability: 'str', proficient: true, die: '1', damageType: 'bludgeoning', range: '5 ft', melee: true, note: '1 + STR damage.', unarmed: true },
  ],
  handItems: [
    { id: 'rapier', label: 'Rapier', hands: 1 },
    { id: 'hand-crossbow', label: 'Hand crossbow', hands: 1 },
    { id: 'dagger', label: 'Dagger', hands: 1 },
    { id: 'concertina', label: 'Concertina', hands: 2, focus: true, inventoryId: 'gear-concertina' },
  ],
  startHands: { left: null, right: 'rapier' },
  inventory: [
    { id: 'gear-armor', name: 'Studded leather armor', quantity: 1, notes: 'Worn', tags: ['worn'] },
    { id: 'gear-cloak', name: 'Cloak of Protection', quantity: 1, notes: 'Attuned (1 of 3): +1 AC and saves, already counted', tags: ['worn', 'attuned'] },
    { id: 'gear-concertina', name: 'Concertina', quantity: 1, notes: 'Spellcasting focus and instrument', tags: ['instrument', 'focus', 'two-handed'] },
    { id: 'gear-pack', name: 'Diplomat’s pack', quantity: 1, notes: 'Chest, map and scroll cases, fine clothes, ink and pen, lamp, 2 flasks of oil, paper, perfume, sealing wax, soap', tags: ['container'] },
    { id: 'gear-rope', name: 'Silk rope (50 ft) and grappling hook', quantity: 1, notes: '', tags: ['gear'] },
    { id: 'gear-camp', name: 'Backpack, bedroll, waterskin, tinderbox', quantity: 1, notes: '3 days of rations', tags: ['container'] },
    { id: 'gear-coins', name: 'Belt pouch', quantity: 1, notes: '10 gp', tags: ['container'] },
  ],
  songOfRest: 'd6',
  mantle: { resource: 'inspiration', temp: 8, targets: CHA },
  features: [
    { name: 'Spellcasting', source: 'Bard 1', desc: `Charisma. Spell save DC ${DC}, spell attack +${ATK}. 3 cantrips and 8 spells known. A musical instrument is your focus. Ritual casting for known ritual spells. Slots 4 / 3 / 2.` },
    { name: 'Bardic Inspiration', source: 'Bard 1', desc: `d8, ${CHA} uses. Bonus action, a creature other than you within 60 ft that can hear you, for 10 minutes. Font of Inspiration (5): all uses return on a short or long rest.` },
    { name: 'Jack of All Trades', source: 'Bard 2', desc: `Add half your proficiency bonus (+${JOAT}) to any ability check that doesn’t already include it — initiative too.` },
    { name: 'Song of Rest', source: 'Bard 2', desc: 'If you perform during a short rest, you and friendly creatures who hear it and spend at least one Hit Die regain an extra 1d6 HP at the end of the rest.' },
    { name: 'Expertise', source: 'Bard 3', desc: 'Double proficiency in Persuasion and Stealth.' },
    { name: 'Mantle of Inspiration', source: 'Glamour 3', desc: `Bonus action, spend one Bardic Inspiration: up to ${CHA} creatures within 60 ft that you can see and that can see you gain 8 temporary HP, and each can use its reaction to move up to its speed without provoking opportunity attacks.` },
    { name: 'Enthralling Performance', source: 'Glamour 3', desc: `Perform for 1 minute, then up to ${CHA} humanoids within 60 ft make a DC ${DC} WIS save or are charmed for 1 hour. Once per short or long rest.` },
    { name: 'Cloak of Protection', source: 'Magic item', desc: '+1 AC and +1 to every saving throw, already counted. Without it: AC 14 and every save 1 lower.' },
    { name: 'Darkvision', source: 'Half-Elf', desc: '60 ft: dim light as if bright, darkness as if dim. In darkness you see only shades of grey.' },
    { name: 'Fey Ancestry', source: 'Half-Elf', desc: 'Advantage on saves against being charmed; magic can’t put you to sleep.' },
    { name: 'Skill Versatility', source: 'Half-Elf', desc: 'Proficiency in Deception and Perception.' },
    { name: 'Researcher', source: 'Sage', desc: 'When you don’t know a piece of lore, you often know where and from whom to learn it.' },
  ],
  proficiencies: [
    { label: 'Armor', text: 'Light armor' },
    { label: 'Weapons', text: 'Simple weapons, hand crossbows, longswords, rapiers, shortswords' },
    { label: 'Tools', text: 'Concertina, lute and flute' },
    { label: 'Saving throws', text: 'Dexterity, Charisma' },
    { label: 'Languages', text: 'Common, Elvish, Sylvan, Dwarvish, Undercommon' },
  ],
  tips: [
    { title: 'Your turn in ten seconds', body: 'Bonus action first: Healing Word an ally who is down, otherwise Bardic Inspiration. Then your action: Vicious Mockery by default, or Hypnotic Pattern when a fight opens. Then move somewhere out of reach.' },
    { title: 'Healing Word is a wake-up call', body: 'Use it on allies at 0 HP. After a bonus-action spell the only other spell that turn is an action cantrip, so choose between Healing Word and a big spell.' },
    { title: 'One concentration at a time', body: 'Hypnotic Pattern, Heroism, Tasha’s and Invisibility all need concentration. When you take damage: CON save (+3 with the cloak), DC 10 or half the damage.' },
    { title: 'Inspiration timing', body: 'Hand the die out before the roll. The ally adds it after seeing the roll, before the DM announces the result.' },
  ],
  turnHints: {
    bonus: 'Healing Word if someone is at 0 HP; otherwise inspire whoever is about to roll something scary.',
    action: 'Vicious Mockery by default. Hypnotic Pattern first when a fight starts.',
    move: 'End out of reach, but where allies can still see you: Mantle and Healing Word need sight.',
  },
  houseRules: { freeDrawStow: false, sanity: true },
};
