import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Playbook, parsePlaybook, sortPlaybooks } from '../shared/playbooks.ts';

/** Beside the bundle (dist/server/assets/playbooks, see scripts/copy-server-assets.mjs), or in the repository when running from source. */
const PLAYBOOK_DIRS = ['./assets/playbooks/', '../../playbooks/'];

function playbookDir(): string {
  for (const dir of PLAYBOOK_DIRS) {
    const found = fileURLToPath(new URL(dir, import.meta.url));
    if (fs.existsSync(found)) return found;
  }
  throw new Error(`Missing the playbooks directory (looked in ${PLAYBOOK_DIRS.join(', ')} next to the server).`);
}

export function loadPlaybooks(dir = playbookDir()): Playbook[] {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md'));
  return sortPlaybooks(
    files.map((file) => {
      let playbook: Playbook;
      try {
        playbook = parsePlaybook(fs.readFileSync(path.join(dir, file), 'utf8'));
      } catch (error) {
        throw new Error(`Playbook ${file}: ${(error as Error).message}`);
      }
      if (`${playbook.name}.md` !== file) throw new Error(`Playbook ${file}: \`name\` is "${playbook.name}", but must equal the file name without .md.`);
      return playbook;
    }),
  );
}

/** Every playbook, loaded once when the server starts. */
export const PLAYBOOKS: readonly Playbook[] = loadPlaybooks();
