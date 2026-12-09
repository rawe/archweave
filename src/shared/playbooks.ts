/**
 * A playbook is the procedure for a whole job an agent does in ArchWeave ("document this codebase").
 * Playbooks live as Markdown files in `playbooks/` at the repository root, the single source of truth:
 * flat `key: value` frontmatter between `---` fences, then the body.
 */
export interface Playbook {
  /** The file name without `.md`; also the `get_guide` topic and the MCP prompt name. */
  name: string;
  title: string;
  /** The sentence a human says to start the job. */
  prompt: string;
  /** When the playbook applies. */
  description: string;
  body: string;
}

const KEYS = ['name', 'title', 'prompt', 'description'] as const;

export function parsePlaybook(text: string): Playbook {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[0]?.trim() !== '---') throw new Error('A playbook starts with a `---` frontmatter fence.');
  const end = lines.indexOf('---', 1);
  if (end < 0) throw new Error('A playbook needs a closing `---` after its frontmatter.');
  const meta = new Map<string, string>();
  for (const line of lines.slice(1, end)) {
    const colon = line.indexOf(':');
    if (colon > 0) meta.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }
  const [name, title, prompt, description] = KEYS.map((key) => {
    const value = meta.get(key);
    if (!value) throw new Error(`A playbook's frontmatter needs \`${key}\`.`);
    return value;
  }) as [string, string, string, string];
  return { name, title, prompt, description, body: lines.slice(end + 1).join('\n').trim() };
}

/** The order playbooks are listed in; others follow by name. */
const ORDER = ['document-codebase', 'design-from-scratch', 'build-from-model', 'plan-feature'];

export function sortPlaybooks(playbooks: Playbook[]): Playbook[] {
  const rank = (p: Playbook) => (ORDER.includes(p.name) ? ORDER.indexOf(p.name) : ORDER.length);
  return [...playbooks].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
