import * as path from 'node:path';

export interface AppPaths {
  /** `~/Documents/Field Guide Demo` (or the parent of FIELD_GUIDE_DATA_DIR). */
  root: string;
  /** One `<key>.json` per stored key. */
  dataDir: string;
  backupsDir: string;
  windowStateFile: string;
}

/**
 * Default layout under the user's Documents folder:
 *
 *   Field Guide Demo/
 *     data/              ← FileStore (FIELD_GUIDE_DATA_DIR overrides this folder)
 *       corrupt/         ← quarantined unreadable files
 *     backups/           ← rotating snapshots (sibling of the data folder)
 *     window-state.json
 */
export function resolveAppPaths(documentsDir: string, env: NodeJS.ProcessEnv = process.env): AppPaths {
  const override = env['FIELD_GUIDE_DATA_DIR']?.trim();
  const dataDir = override ? path.resolve(override) : path.join(documentsDir, 'Field Guide Demo', 'data');
  const root = path.dirname(dataDir);
  return {
    root,
    dataDir,
    backupsDir: path.join(root, 'backups'),
    windowStateFile: path.join(root, 'window-state.json'),
  };
}
