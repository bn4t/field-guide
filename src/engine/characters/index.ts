import { CharacterDef } from '../defs';
import { ARTIFICER } from './artificer';
import { BARD } from './bard';

export { ARTIFICER, BARD };
export const CHARACTERS: readonly CharacterDef[] = [ARTIFICER, BARD];
export const characterById = (id: string): CharacterDef | undefined => CHARACTERS.find(c => c.id === id);

/** Original saves use the bare character id. Additional saves append a random suffix. */
export function characterForSave(id: string): CharacterDef | undefined {
  return characterById(id.replace(/\.[a-f0-9]{32}$/, ''));
}
