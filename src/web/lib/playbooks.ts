import { type Playbook, parsePlaybook, sortPlaybooks } from '../../shared/playbooks.ts';

/** The agent playbooks, read from `playbooks/` at build time, for the prompts the UI suggests. */
const files = import.meta.glob<string>('../../../playbooks/*.md', { query: '?raw', import: 'default', eager: true });

export const PLAYBOOKS: readonly Playbook[] = sortPlaybooks(Object.values(files).map(parsePlaybook));

export function playbook(name: string): Playbook | undefined {
  return PLAYBOOKS.find((p) => p.name === name);
}
