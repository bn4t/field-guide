/**
 * What a character can hold: the defined hand items, plus inventory items by their tags.
 * Kept apart from derive so state normalisation can use it without an import cycle.
 */
import { CharacterDef, HandItemDef, InventoryItem, ItemTag } from './defs';
import type { CharacterState } from './state';

/** Tags that put an item in the everyday draw list; anything else is "something else you could hold". */
const DRAW_TAGS: ReadonlySet<ItemTag> = new Set(['weapon', 'shield', 'focus', 'instrument', 'tool', 'consumable']);
const INSTRUMENTS = /\b(?:bagpipes|drum|dulcimer|flute|lute|lyre|horn|pan ?flute|shawm|viol|concertina|fiddle|harp|violin|ocarina|bell|whistle)s?\b/i;
const WEAPONS = /\b(?:club|dagger|greatclub|handaxe|javelin|light hammer|mace|quarterstaff|sickle|spear|crossbow|dart|shortbow|sling|battleaxe|flail|glaive|greataxe|greatsword|halberd|lance|longsword|maul|morningstar|pike|rapier|scimitar|shortsword|trident|war pick|warhammer|whip|blowgun|longbow|net|sword|axe|bow)s?\b/i;

/**
 * An item's tags: its own, else the character's starting item with the same id, else a best guess from
 * the name and notes (items saved before tags existed, or typed in by hand).
 */
export function itemTags(def: CharacterDef, item: InventoryItem): ItemTag[] {
  if (item.tags) return item.tags;
  return def.inventory.find(i => i.id === item.id)?.tags ?? guessTags(item);
}

export function guessTags(item: InventoryItem): ItemTag[] {
  const name = item.name, text = `${item.name} ${item.notes}`;
  const out: ItemTag[] = [];
  if (/\bworn\b/i.test(item.notes)) out.push('worn');
  if (/\battuned\b/i.test(item.notes)) out.push('attuned');
  if (/\binfus(?:ed|ion)\b/i.test(text)) out.push('infused');
  if (/\b(?:two-handed|2-handed|two hands)\b/i.test(text)) out.push('two-handed');
  if (/\bshield\b/i.test(name)) out.push('shield');
  if (/\b(?:focus|arcane focus|holy symbol|druidic focus|orb|crystal|rod|staff|wand|totem|amulet|emblem|reliquary)\b/i.test(text)) out.push('focus');
  if (INSTRUMENTS.test(name)) out.push('instrument');
  if (/\b(?:tools?|supplies|kit)\b/i.test(name)) out.push('tool');
  if (WEAPONS.test(name)) out.push('weapon');
  if (/\b(?:potion|scroll|oil|antitoxin|elixir|flask|vial|caltrops|ball bearings|acid|alchemist’?s fire)\b/i.test(name)) out.push('consumable');
  if (/\b(?:pack|bag|backpack|pouch|case|chest|sack|quiver)\b/i.test(name)) out.push('container');
  return out.length ? out : ['gear'];
}

export function handItems(def: CharacterDef, s: CharacterState): HandItemDef[] {
  const has = (id?: string) => !id || s.inventory.some(i => i.id === id && i.quantity > 0);
  const out = def.handItems.filter(h => has(h.inventoryId) && h.id !== 'cannon');
  if (def.cannon && s.cannon?.size === 'tiny') out.push({ id: 'cannon', label: `Tiny ${def.cannon.name}`, hands: 1 });
  const known = new Set(def.handItems.map(h => h.inventoryId).filter(Boolean));
  const labels = new Set(def.handItems.map(h => h.label.toLowerCase()));
  const norm = (t: string) => t.toLowerCase().replace(/[’']/g, '').replace(/\s+/g, ' ');
  const from = def.spellcasting.focusFrom ?? [];
  for (const item of s.inventory) {
    if (known.has(item.id) || item.quantity < 1 || labels.has(item.name.toLowerCase())) continue;
    const tags = itemTags(def, item);
    // Worn armor and worn or attuned gear aren't held in a hand.
    if (item.id === def.armor.inventoryId || tags.includes('worn') || tags.includes('attuned')) continue;
    // A set of tools counts (Magical Tinkering, an artificer's focus) only when it's one the character is proficient with.
    const tool = tags.includes('tool') ? def.tools.find(t => norm(item.name).includes(norm(t.name).replace(/ (tools|supplies)$/, ''))) : undefined;
    const focus = tags.includes('focus') || (tags.includes('instrument') && from.includes('instrument'))
      || (tags.includes('infused') && from.includes('infused')) || (!!tool && from.includes('tool'));
    out.push({
      id: `inventory:${item.id}`, label: item.name, hands: tags.includes('two-handed') ? 2 : 1,
      ...(tool ? { tool: true } : {}), ...(focus ? { focus: true } : {}),
      ...(tool && def.cannon?.tools.includes(tool.id) ? { cannonTool: true } : {}),
      ...(tags.some(t => DRAW_TAGS.has(t)) || focus ? {} : { incidental: true }),
    });
  }
  if (!s.dropped?.length) return out;
  const down = new Set(s.dropped);
  return out.map(h => down.has(h.id) ? { ...h, dropped: true } : h);
}

export function handItem(def: CharacterDef, s: CharacterState, id: string | null): HandItemDef | null {
  if (!id) return null;
  return handItems(def, s).find(h => h.id === id) ?? null;
}
