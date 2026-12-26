/**
 * Demo Artificer — Rock Gnome Artificer 7 (Artillerist).
 * 2014 rules: PHB + Tasha's Cauldron of Everything.
 *
 * STR 8 · DEX 14 · CON 16 · INT 19 · WIS 10 · CHA 8. Proficiency +3.
 * HP: 8 + 3 at 1st, then 6 × (5 + 3) = 59. AC: breastplate 14 + DEX 2 (max 2)
 * + 1 Enhanced Defense = 17, +2 with the shield in hand.
 */
import { HOUR, MINUTE } from '../core';
import { CharacterDef, SpellDef } from '../defs';

const LEVEL = 7;
const INT = 4;
const PROF = 3;
const DC = 8 + PROF + INT; // 15
const ATK = PROF + INT; // +7

const spells: SpellDef[] = [
  {
    id: 'fire-bolt', use: 'attack', name: 'Fire Bolt', level: 0, school: 'Evocation', time: 'action', range: '120 ft', components: 'V, S', duration: 'Instantaneous',
    attack: true, firearm: true, featured: true,
    summary: `d20+${ATK} to hit → 2d10 fire (+1d8 through the wand)`,
    desc: 'Ranged spell attack against one creature or object. On a hit, 2d10 fire damage (cantrip damage at 5th level). An unattended flammable object it hits ignites. Cast it through the Arcane Firearm wand to add +1d8 to the damage.',
    rolls: () => [{ label: 'To hit', spec: `d20+${ATK}`, kind: 'attack' }, { label: 'Damage', spec: '2d10', kind: 'damage', damageType: 'fire' }, { label: 'Damage + wand', spec: '2d10+1d8', kind: 'damage', damageType: 'fire', firearm: true }],
  },
  {
    id: 'mending', use: 'utility', name: 'Mending', level: 0, school: 'Transmutation', time: 'minute', castSeconds: MINUTE, range: 'Touch', components: 'V, S, M (two lodestones)', duration: 'Instantaneous',
    summary: 'Repairs one break or tear · Cannon regains 2d6 HP',
    desc: 'Repairs a single break or tear in an object no larger than 1 ft in any dimension. On Cannon (Eldritch Cannon) it restores 2d6 hit points. The 1-minute casting time needs your concentration, so it ends a concentration spell you’re maintaining.',
    rolls: () => [{ label: 'Cannon repair', spec: '2d6', kind: 'heal', cannon: true }],
  },
  {
    id: 'shield', use: 'defense', name: 'Shield', level: 1, school: 'Abjuration', time: 'reaction', range: 'Self', components: 'V, S', duration: '1 round', always: true,
    acBonus: 5, trigger: 'when you are hit by an attack or targeted by magic missile',
    summary: '+5 AC until the start of your next turn, including against the triggering attack',
    desc: 'Reaction when you are hit by an attack or targeted by magic missile. Until the start of your next turn you have +5 AC, including against the triggering attack, and take no damage from magic missile. Say it before the DM rolls damage.',
  },
  {
    id: 'thunderwave', use: 'attack', name: 'Thunderwave', level: 1, school: 'Evocation', time: 'action', range: 'Self (15-ft cube)', components: 'V, S', duration: 'Instantaneous', always: true,
    save: 'con', firearm: true, push: 10,
    summary: `DC ${DC} CON → 2d8 thunder and pushed 10 ft; half, no push on a save (+1d8 wand)`,
    desc: `Each creature in a 15-ft cube originating from you makes a DC ${DC} Constitution save. Failure: 2d8 thunder damage and pushed 10 ft away. Success: half damage, not pushed. Unsecured objects entirely in the area are pushed 10 ft. The boom is audible out to 300 ft.`,
    upcast: '+1d8 per slot level above 1st.',
    rolls: slot => [{ label: 'Damage', spec: `${slot + 1}d8`, kind: 'damage', damageType: 'thunder' }, { label: 'Damage + wand', spec: `${slot + 1}d8+1d8`, kind: 'damage', damageType: 'thunder', firearm: true }],
  },
  {
    id: 'cure-wounds', use: 'heal', name: 'Cure Wounds', level: 1, school: 'Evocation', time: 'action', range: 'Touch', components: 'V, S', duration: 'Instantaneous',
    targets: 'self-or-other',
    summary: `Heal 1d8 + ${INT}`,
    desc: 'A creature you touch regains 1d8 + your spellcasting modifier hit points. No effect on undead or constructs — so not on Cannon. An ally at 0 HP wakes up.',
    upcast: '+1d8 per slot level above 1st.',
    rolls: slot => [{ label: 'Healing', spec: `${slot}d8+${INT}`, kind: 'heal' }],
  },
  {
    id: 'faerie-fire', use: 'control', name: 'Faerie Fire', level: 1, school: 'Evocation', time: 'action', range: '60 ft', components: 'V', duration: 'Concentration, up to 1 minute',
    durationSec: MINUTE, conc: true, save: 'dex', featured: true,
    summary: `DC ${DC} DEX · outlined creatures grant advantage, can’t be invisible`,
    desc: `Each creature in a 20-ft cube makes a DC ${DC} Dexterity save or is outlined in light for the duration. Attack rolls against an affected creature or object have advantage if the attacker can see it, and it can’t benefit from being invisible. Allies inside the cube save too, and objects there are outlined automatically.`,
  },
  {
    id: 'grease', use: 'control', name: 'Grease', level: 1, school: 'Conjuration', time: 'action', range: '60 ft', components: 'V, S, M (a bit of pork rind or butter)', duration: '1 minute',
    save: 'dex', effect: { name: 'Grease (10-ft square)', durationSec: MINUTE },
    summary: `DC ${DC} DEX or fall prone · difficult terrain for 1 minute`,
    desc: `Slick grease covers a 10-ft square: difficult terrain for 1 minute. Each creature standing in it when it appears, entering it, or ending its turn there makes a DC ${DC} Dexterity save or falls prone. No concentration. Prone targets more than 5 ft away are harder to hit: Fire Bolt, Scorching Ray and the ballista roll with disadvantage against them.`,
  },
  {
    id: 'detect-magic', use: 'utility', name: 'Detect Magic', level: 1, school: 'Divination', time: 'action', range: 'Self (30 ft)', components: 'V, S', duration: 'Concentration, up to 10 minutes',
    durationSec: 10 * MINUTE, conc: true, ritual: true,
    summary: 'Sense magic within 30 ft · ritual: +10 minutes, no slot',
    desc: 'For the duration you sense the presence of magic within 30 ft, and can use your action to see a faint aura around a visible magical creature or object and learn its school. Blocked by 1 ft of stone, 1 inch of common metal, a thin sheet of lead, or 3 ft of wood or dirt. As a ritual it takes 10 minutes longer and uses no slot.',
  },
  {
    id: 'scorching-ray', use: 'attack', name: 'Scorching Ray', level: 2, school: 'Evocation', time: 'action', range: '120 ft', components: 'V, S', duration: 'Instantaneous', always: true,
    attack: true, firearm: true, featured: true, rays: slot => slot + 1,
    summary: `3 rays · each d20+${ATK} → 2d6 fire (+1d8 wand on one)`,
    desc: 'Three rays of fire; aim them at one target or several. Make a ranged spell attack for each ray. On a hit, the target takes 2d6 fire damage. Arcane Firearm adds +1d8 to one damage roll of the spell.',
    upcast: 'One more ray per slot level above 2nd.',
    rolls: () => [{ label: 'Ray to hit', spec: `d20+${ATK}`, kind: 'attack' }, { label: 'Ray damage', spec: '2d6', kind: 'damage', damageType: 'fire' }, { label: 'Ray damage + wand', spec: '2d6+1d8', kind: 'damage', damageType: 'fire', firearm: true }],
  },
  {
    id: 'shatter', use: 'attack', name: 'Shatter', level: 2, school: 'Evocation', time: 'action', range: '60 ft', components: 'V, S, M (a chip of mica)', duration: 'Instantaneous', always: true,
    save: 'con', firearm: true,
    summary: `DC ${DC} CON → 3d8 thunder, half on a save (+1d8 wand)`,
    desc: `A loud ringing noise in a 10-ft-radius sphere. Each creature there makes a DC ${DC} Constitution save: 3d8 thunder damage on a failure, half on a success. Creatures made of inorganic material such as stone, crystal or metal have disadvantage. Nonmagical objects that aren’t worn or carried also take the damage. Audible far away.`,
    upcast: '+1d8 per slot level above 2nd.',
    rolls: slot => [{ label: 'Damage', spec: `${slot + 1}d8`, kind: 'damage', damageType: 'thunder' }, { label: 'Damage + wand', spec: `${slot + 1}d8+1d8`, kind: 'damage', damageType: 'thunder', firearm: true }],
  },
  {
    id: 'web', use: 'control', name: 'Web', level: 2, school: 'Conjuration', time: 'action', range: '60 ft', components: 'V, S, M (a bit of spiderweb)', duration: 'Concentration, up to 1 hour',
    durationSec: HOUR, conc: true, save: 'dex', featured: true, zone: true,
    summary: `DC ${DC} DEX or restrained · 20-ft cube of difficult terrain`,
    desc: `A 20-ft cube of sticky webbing, anchored between two solid masses or across a floor, wall or ceiling (otherwise it collapses at the start of your next turn). Difficult terrain and lightly obscured. A creature starting its turn in it or entering it makes a DC ${DC} Dexterity save or is restrained while in the web. A restrained creature can use its action for a Strength check against DC ${DC} to break free. Each 5-ft cube exposed to fire burns away in 1 round, dealing 2d4 fire to creatures starting their turn in the fire.`,
  },
  {
    id: 'invisibility', use: 'buff', name: 'Invisibility', level: 2, school: 'Illusion', time: 'action', range: 'Touch', components: 'V, S, M (an eyelash in gum arabic)', duration: 'Concentration, up to 1 hour',
    durationSec: HOUR, conc: true, targets: 'self-or-other', selfInvisible: true,
    summary: 'Invisible up to 1 hour · ends when the target attacks or casts a spell',
    desc: 'A creature you touch becomes invisible until the spell ends. Anything it is wearing or carrying is invisible as long as it is on its person. The spell ends for a target that attacks or casts a spell.',
    upcast: 'One more creature per slot level above 2nd.',
  },
  {
    id: 'lesser-restoration', use: 'heal', name: 'Lesser Restoration', level: 2, school: 'Abjuration', time: 'action', range: 'Touch', components: 'V, S', duration: 'Instantaneous',
    targets: 'self-or-other', cures: ['blinded', 'deafened', 'paralyzed', 'poisoned'],
    summary: 'End one disease or blinded, deafened, paralyzed or poisoned',
    desc: 'Touch a creature to end either one disease or one condition afflicting it: blinded, deafened, paralyzed or poisoned. It doesn’t restore hit points.',
  },
];

export const ARTIFICER: CharacterDef = {
  id: 'artificer',
  name: 'Demo Artificer',
  short: 'Artificer',
  campaign: 'Demo campaign',
  accent: { dark: '#4fc6a4', light: '#0f7360', ink: '#05271e' },
  banner: { src: 'art/valley.webp', alt: 'An alpine river winding past pines and a distant watchtower' },
  portrait: { src: 'art/artificer.svg', alt: 'Artificer class icon' },
  race: 'Rock Gnome',
  size: 'Small',
  className: 'Artificer',
  subclass: 'Artillerist',
  background: 'Guild Artisan',
  alignment: 'Neutral Good',
  level: LEVEL,
  scores: { str: 8, dex: 14, con: 16, int: 19, wis: 10, cha: 8 },
  saveProf: ['con', 'int'],
  saveBonus: 0,
  saveAdvantages: [{ vs: 'magic', abilities: ['int', 'wis', 'cha'], source: 'Gnome Cunning' }],
  saveNotes: ['Gnome Cunning: advantage on INT, WIS and CHA saves against magic.'],
  skills: { Arcana: 1, History: 1, Insight: 1, Investigation: 1, Perception: 1 },
  tools: [
    { id: 'thieves', name: 'Thieves’ tools', ability: 'dex', expertise: true, note: 'Locks and traps' },
    { id: 'tinkers', name: 'Tinker’s tools', ability: 'int', expertise: true, note: 'Repair, jury-rig, clockwork' },
    { id: 'smiths', name: 'Smith’s tools', ability: 'int', expertise: true, note: 'Metalwork; builds Cannon' },
    { id: 'alchemists', name: 'Alchemist’s supplies', ability: 'int', expertise: true, note: 'Identify substances, brew' },
    { id: 'woodcarvers', name: 'Woodcarver’s tools', ability: 'int', expertise: true, note: 'Artillerist proficiency; builds Cannon' },
  ],
  extraChecks: [
    { label: 'Artificer’s Lore (History on magic items, alchemy, devices)', ability: 'int', bonus: 2 * PROF, note: 'Rock Gnome: twice your proficiency instead of once.' },
  ],
  jackOfAllTrades: false,
  hpMax: 59,
  hitDie: 8,
  armor: { name: 'Breastplate', base: 14, dexCap: 2, bonus: 1, inventoryId: 'gear-armor' },
  acItems: [],
  speed: 25,
  senses: 'Darkvision 60 ft',
  languages: 'Common, Gnomish',
  spellcasting: {
    ability: 'int', kind: 'prepared', slots: [4, 3], preparedMax: INT + Math.floor(LEVEL / 2), focusRequired: true, focusFrom: ['tool', 'infused'], ritual: true,
    focusNote: 'Artificer spellcasting needs a focus in hand: the Arcane Firearm wand, a set of tools, or an infused item. Draw one first.',
  },
  spells,
  defaultPrepared: ['Cure Wounds', 'Faerie Fire', 'Grease', 'Detect Magic', 'Web', 'Invisibility', 'Lesser Restoration'],
  resources: [
    {
      id: 'flash', name: 'Flash of Genius', short: 'Flash of Genius', max: INT, recharge: 'long',
      desc: `Reaction when you or a creature you can see within 30 ft makes an ability check or saving throw: add +${INT} to the roll. ${INT} uses per long rest. Not for attack rolls.`,
      uses: [],
    },
    {
      id: 'cannon-free', name: 'Free Eldritch Cannon', short: 'free cannon build', max: 1, recharge: 'long', internal: true,
      desc: 'Build Cannon once per long rest without a spell slot; after that, each build costs a spell slot.',
      uses: [],
    },
    {
      id: 'bolts', name: 'Crossbow bolts', short: 'bolts', max: 20, recharge: 'never', ammo: true,
      desc: 'Each light crossbow attack spends one. After the fight, a minute of searching recovers half of those fired.',
      uses: [],
    },
  ],
  attacks: [
    { id: 'crossbow', name: 'Light crossbow', ability: 'dex', proficient: true, die: '1d8', damageType: 'piercing', range: '80/320 ft', melee: false, note: 'Two hands to fire. Disadvantage beyond 80 ft or with a hostile creature within 5 ft.', ammo: 'bolts', requires: 'crossbow', properties: ['ammunition', 'loading', 'range', 'two-handed'] },
    { id: 'hammer', name: 'Smith’s hammer (improvised)', ability: 'str', proficient: false, die: '1d4', damageType: 'bludgeoning', range: '5 ft', melee: true, note: 'An improvised weapon; the DM may treat it as a light hammer.', requires: 'hammer' },
    { id: 'unarmed', name: 'Unarmed strike', ability: 'str', proficient: true, die: '1', damageType: 'bludgeoning', range: '5 ft', melee: true, note: '1 + STR damage.', unarmed: true },
  ],
  handItems: [
    { id: 'shield', label: 'Shield', hands: 1, inventoryId: 'gear-armor', shieldAc: 2, worn: true, donAction: true },
    { id: 'wand', label: 'Arcane Firearm wand', hands: 1, inventoryId: 'gear-wand', focus: true },
    { id: 'crossbow', label: 'Light crossbow', hands: 2, inventoryId: 'gear-crossbow' },
    { id: 'hammer', label: 'Smith’s hammer', hands: 1, inventoryId: 'gear-hammer' },
    { id: 'thieves', label: 'Thieves’ tools', hands: 1, inventoryId: 'gear-tools', tool: true, focus: true },
    { id: 'tinkers', label: 'Tinker’s tools', hands: 1, inventoryId: 'gear-tools', tool: true, focus: true },
    { id: 'smiths', label: 'Smith’s tools', hands: 1, inventoryId: 'gear-tools', tool: true, focus: true, cannonTool: true },
    { id: 'alchemists', label: 'Alchemist’s supplies', hands: 1, inventoryId: 'gear-tools', tool: true, focus: true },
  ],
  startHands: { left: 'shield', right: 'wand' },
  inventory: [
    { id: 'gear-armor', name: 'Breastplate +1 (Enhanced Defense) and shield', quantity: 1, notes: 'Infused armor', tags: ['worn', 'infused', 'shield'] },
    { id: 'gear-wand', name: 'Carved Arcane Firearm wand', quantity: 1, notes: 'Spellcasting focus', tags: ['focus'] },
    { id: 'gear-bag', name: 'Bag of Holding', quantity: 1, notes: 'Infused item', tags: ['container', 'infused'] },
    { id: 'gear-crossbow', name: 'Light crossbow', quantity: 1, notes: 'Bolts are counted under resources', tags: ['weapon', 'two-handed'] },
    { id: 'gear-tools', name: 'Tool sets', quantity: 4, notes: 'Thieves’, tinker’s, smith’s and alchemist’s tools', tags: ['tool'] },
    { id: 'gear-pack', name: 'Dungeoneer’s pack', quantity: 1, notes: 'Standard adventuring supplies', tags: ['container'] },
    { id: 'gear-hammer', name: 'Smith’s hammer', quantity: 1, notes: '', tags: ['weapon'] },
  ],
  cannon: {
    name: 'Cannon', ac: 18, hpPerLevel: 5, durationSec: HOUR, rangeFt: 60, moveFt: 15, freeResource: 'cannon-free', tools: ['smiths', 'woodcarvers'],
    forms: [
      {
        id: 'ballista', name: 'Force Ballista', summary: `d20+${ATK} → 2d8 force, push 5 ft`,
        desc: `Ranged spell attack (+${ATK}) from the cannon at one creature or object within 120 ft. On a hit, 2d8 force damage, and a creature is pushed up to 5 ft away from the cannon.`,
        push: 5,
        rolls: [{ label: 'Ballista to hit', spec: `d20+${ATK}`, kind: 'attack' }, { label: 'Ballista damage', spec: '2d8', kind: 'damage', damageType: 'force' }],
      },
      {
        id: 'flame', name: 'Flamethrower', summary: `15-ft cone · DC ${DC} DEX → 2d8 fire, half on a save`,
        desc: `Fire in a 15-ft cone you designate. Each creature there makes a DC ${DC} Dexterity save: 2d8 fire on a failure, half on a success. Ignites flammable objects in the area that aren’t worn or carried.`,
        rolls: [{ label: 'Flame damage', spec: '2d8', kind: 'damage', damageType: 'fire' }],
      },
      {
        id: 'protector', name: 'Protector', summary: `1d8+${INT} temp HP to Cannon and each creature you choose within 10 ft`,
        desc: `A burst of positive energy: the cannon and each creature of your choice within 10 ft of it gain temporary hit points equal to 1d8 + ${INT} (minimum +1). Temporary HP don’t stack.`,
        rolls: [{ label: 'Temporary HP', spec: `1d8+${INT}`, kind: 'temp' }],
      },
    ],
  },
  flashOfGenius: { resource: 'flash', bonus: INT, rangeFt: 30 },
  arcaneFirearm: { item: 'wand', die: '1d8' },
  magicalTinkering: { max: INT },
  features: [
    { name: 'Magical Tinkering', source: 'Artificer 1', desc: `Action, with thieves’ or artisan’s tools in hand: give a Tiny nonmagical object one property — light (5-ft dim), a recorded message (up to 6 seconds, plays when tapped), a continuous odor or sound, or a static visual on one surface. Up to ${INT} objects at once; the oldest ends if you exceed that. Action to end one.` },
    { name: 'Spellcasting', source: 'Artificer 1', desc: `Intelligence. Spell save DC ${DC}, spell attack +${ATK}. Prepare ${INT + Math.floor(LEVEL / 2)} spells after a long rest; Artillerist spells are always prepared. A focus — thieves’ tools, artisan’s tools or an infused item — must be in hand when you cast. Ritual casting for prepared ritual spells.` },
    { name: 'Infuse Item', source: 'Artificer 2', desc: 'Known infusions: 6. Infused items at once: 3. Active: Enhanced Defense (breastplate), Bag of Holding. Ask your DM before swapping infusions after a long rest.' },
    { name: 'Eldritch Cannon', source: 'Artillerist 3', desc: 'Action with smith’s or woodcarver’s tools: create a Small or Tiny cannon (AC 18, 5 × artificer level HP, immune to poison and psychic damage) for 1 hour. Once per long rest for free, otherwise expend a spell slot. Only one at a time. Bonus action within 60 ft: activate it and move it up to 15 ft. Mending repairs 2d6. Action to dismiss.' },
    { name: 'Arcane Firearm', source: 'Artillerist 5', desc: 'Spells cast through the carved wand add +1d8 to one of the spell’s damage rolls.' },
    { name: 'The Right Tool for the Job', source: 'Artificer 3', desc: 'With thieves’ or artisan’s tools in hand, magically create one set of artisan’s tools in 1 hour (during a short or long rest). It vanishes when you use this again.' },
    { name: 'Tool Expertise', source: 'Artificer 6', desc: 'Double proficiency bonus on any ability check that uses your proficiency with a tool.' },
    { name: 'Flash of Genius', source: 'Artificer 7', desc: `Reaction: +${INT} to an ability check or saving throw made by you or a creature you can see within 30 ft. ${INT} uses per long rest.` },
    { name: 'Gnome Cunning', source: 'Rock Gnome', desc: 'Advantage on Intelligence, Wisdom and Charisma saving throws against magic.' },
    { name: 'Artificer’s Lore', source: 'Rock Gnome', desc: 'History checks about magic items, alchemical objects or technological devices add twice your proficiency bonus.' },
    { name: 'Tinker', source: 'Rock Gnome', desc: 'With tinker’s tools, spend 1 hour and 10 gp of materials to build a Tiny clockwork device: a toy, a fire starter or a music box.' },
    { name: 'Darkvision', source: 'Rock Gnome', desc: '60 ft: dim light as if bright, darkness as if dim. In darkness you see only shades of grey.' },
  ],
  proficiencies: [
    { label: 'Armor', text: 'Light and medium armor, shields' },
    { label: 'Weapons', text: 'Simple weapons' },
    { label: 'Tools', text: 'Thieves’, tinker’s, smith’s and woodcarver’s tools, alchemist’s supplies' },
    { label: 'Saving throws', text: 'Constitution, Intelligence' },
    { label: 'Languages', text: 'Common, Gnomish' },
  ],
  tips: [
    { title: 'Your turn in ten seconds', body: 'Bonus action: fire Cannon. Action: Fire Bolt through the wand, or a control spell when a fight starts. Then move somewhere out of reach, ideally still within 60 ft of Cannon.' },
    { title: 'Keep your reaction for Shield', body: 'Shield turns a hit into a miss: +5 AC until your next turn, against the attack that triggered it too. Flash of Genius uses the same reaction.' },
    { title: 'One concentration at a time', body: 'Web, Faerie Fire, Invisibility and Detect Magic all need concentration. When you take damage, roll a CON save (+6): DC 10 or half the damage, whichever is higher.' },
    { title: 'Your hands matter', body: 'Artificer spells need a focus in hand: the wand, a tool set or an infused item. Cannon needs smith’s tools to build. The light crossbow needs both hands.' },
  ],
  turnHints: {
    bonus: 'Activate Cannon: Force Ballista by default, Protector when friends are hurt.',
    action: 'Fire Bolt through the wand. Web or Faerie Fire when a fight opens.',
    move: 'Stay out of melee and within 60 ft of Cannon.',
  },
  houseRules: { freeDrawStow: true, sanity: false },
};
