# What the rules engine covers

`src/engine/` applies 2014 D&D 5e rules (PHB, DMG, TCoE, XGtE) to one player character. Every change in the app goes through `apply(def, state, action)`, a pure function. It returns the new state, the events for the journal, and a notice for the player. A refusal also carries a typed `code`.

The character data in `src/engine/characters/` drives the engine; no name or rules text is parsed. Another class or race is a new definition file, not engine code.

## Rules it enforces

| Area | What it does | Source |
|---|---|---|
| Time | One in-game clock in seconds. Rounds, rests, rituals, casting times and preparing spells move it. Spells, effects, conditions and the cannon expire on it, and each expiry is logged at the moment it happened. | PHB p.181 |
| Turn economy | Action, bonus action, reaction, movement and the free object interaction. Weapon switches: one free switch per turn. Surprise. The bonus-action spell rule. | PHB p.189–190, 202 |
| Attacks | Extra Attack: attacks per Attack action, from `attacksPerAction`. Action Surge: a resource use with `grants: 'action'`. Loading: one shot per action. Ammunition: a one-handed weapon needs a free hand to load. Thrown weapons leave your hand and must be picked up again. Two-weapon fighting: light melee weapon in each hand, off-hand damage without the ability modifier. A critical hit doubles every damage die. Opportunity attacks are melee only. | PHB p.146–147, 195–196 |
| Situational rolls | Advantage, disadvantage, automatic failures and bonus dice from conditions, exhaustion, Dodge, cover, a hostile creature within 5 ft, long range, a prone target, and effects. Racial save traits: Gnome Cunning against magic, Fey Ancestry against being charmed. | PHB appendix A, p.195–196, 291 |
| Damage | Damage types. Resistance, immunity and vulnerability, from the character, an effect, or the petrified condition. Temporary HP don't stack, and you may keep the old ones. Massive damage. A melee hit within 5 ft on an unconscious or paralyzed creature is a critical hit. Life drain lowers the HP maximum until a long rest. The concentration DC uses the damage after resistance. | PHB p.196–198 |
| Dying | Death saves come at the start of your turn in combat, or six seconds each outside it. Natural 1 and 20. Stabilising, then waking after 1d4 hours. Exhaustion 6. Revive. | PHB p.197 |
| Conditions | All 15. A condition can last a set time, until the start or end of one of your turns, or until a repeat save succeeds (Hold Person). It can also end early on damage, an attack or a spell. Condition immunities, magical sleep, and incapacitation ending concentration, grapples and readied actions. | PHB appendix A |
| Effects | Timed effects that change AC, speed, rolls (Bless +1d4, Bane −1d4, Haste, Slow), resistances or condition immunities, or prevent verbal components (Silence). | PHB spells |
| Spells | Slots, upcasting, prepared and known casters, rituals (including casting from a spellbook), focus and component checks, concentration, readied spells, self-Invisibility. | PHB p.201–205 |
| Hands and items | Two hands. Draw, stow, swap, drop and pick up. Shields take an action to don or doff. Unconscious characters drop what they hold. Item bonuses only count while the item is in the satchel, such as Bard's Cloak of Protection. | PHB p.146, 190 |
| Rests | Short rests with Hit Dice and Song of Rest; moving time on closes the rest. Long rests: once per 24 hours, need 1 HP, fed or unfed exhaustion recovery, and the prepare window afterwards. | PHB p.186, 54 |
| Class features | Eldritch Cannon (free build or a chosen slot), Magical Tinkering, Flash of Genius, Arcane Firearm, Bardic Inspiration (others only, one die each), Mantle of Inspiration, Enthralling Performance. | TCoE, XGtE |

## How it stays sound

- **Normalising.** `normalize()` runs after every action and on every load, so the engine and a save/load round trip agree on a valid character. It enforces finite numbers in range, consistent death state, hands that hold only available items, and matching concentration and readied actions.
- **Untrusted input.** Bad input (NaN, Infinity, malformed durations, unknown ids) is refused with `invalid-input` and never stored.
- **Engine bugs.** An internal error comes back as a refusal with code `internal`. The app doesn't crash and the state doesn't change.
- **Fuzzing.** `conformance/fuzz.spec.ts` runs random and hostile action sequences. It checks the invariants after every step, and checks that every action type is accepted somewhere.

## Not modelled

- Monsters and other party members: the party list in Settings is only names for target fields.
- Levelling up and multiclassing: a definition is fixed at its level.
- An interrupted long rest: undo, then advance the clock instead.
- Grid positions: range, reach and "within 5 ft" are toggles the player sets.
- 2024 rules.
