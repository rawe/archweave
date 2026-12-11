import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { DIAGRAMS_GUIDE, DOCUMENTS_GUIDE, GUIDE, INSTRUCTIONS } from '../src/server/guide.ts';
import { createMcpServer } from '../src/server/mcp.ts';
import { PLAYBOOKS } from '../src/server/playbooks.ts';
import { Repo } from '../src/server/repo.ts';
import { Session } from '../src/server/session.ts';
import { StaleLinks } from '../src/server/stale.ts';
import { Store } from '../src/server/store.ts';
import { parsePlaybook } from '../src/shared/playbooks.ts';
import { tempRepo } from './helpers.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const PLAYBOOK_DIR = path.join(ROOT, 'playbooks');
const PLUGIN = path.join(ROOT, 'plugins/archweave');
const playbookFiles = fs.readdirSync(PLAYBOOK_DIR).filter((f) => f.endsWith('.md'));
const read = (file: string) => fs.readFileSync(file, 'utf8');

const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

async function harness(model: unknown = { name: 'Empty' }) {
  const repo = new Repo(tempRepo({}));
  const server = createMcpServer({ store: new Store({ model }), session: new Session(), repo, stale: new StaleLinks(repo), dataDir: path.join(repo.root, '.archweave'), version: 'test', uiUrl: 'http://localhost:9' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  await client.connect(clientSide);
  clients.push(client);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    if (result.isError) throw new Error(result.content[0]!.text);
    const text = result.content[0]!.text;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  };
  return { client, call };
}

/** Every text that tells an agent what to call: the playbooks, the three guides and the instructions. */
const AGENT_TEXTS: [string, string][] = [
  ...playbookFiles.map((f): [string, string] => [`playbooks/${f}`, read(path.join(PLAYBOOK_DIR, f))]),
  ['modeling guide', GUIDE],
  ['diagrams guide', DIAGRAMS_GUIDE],
  ['documents guide', DOCUMENTS_GUIDE],
  ['instructions', INSTRUCTIONS],
];

describe('playbook files', () => {
  it('all parse, are named after their file and start with a heading', () => {
    expect(playbookFiles.length).toBeGreaterThan(0);
    for (const file of playbookFiles) {
      const p = parsePlaybook(read(path.join(PLAYBOOK_DIR, file)));
      expect(`${p.name}.md`).toBe(file);
      for (const key of ['name', 'title', 'prompt', 'description', 'body'] as const) expect(p[key].trim(), `${file}: ${key}`).not.toBe('');
      expect(p.body, file).toMatch(/^# /);
    }
    expect(PLAYBOOKS.map((p) => p.name).slice(0, 4)).toEqual(['document-codebase', 'design-from-scratch', 'build-from-model', 'plan-feature']);
  });

  it('names the missing frontmatter key', () => {
    expect(() => parsePlaybook('---\nname: x\ntitle: X\nprompt: Do x.\n---\n# X')).toThrow(/`description`/);
  });
});

describe('playbooks over MCP', () => {
  it('get_guide serves every playbook and still the three guides, and its description names every playbook', async () => {
    const { client, call } = await harness();
    for (const p of PLAYBOOKS) expect(await call('get_guide', { topic: p.name })).toBe(p.body);
    expect(await call('get_guide')).toMatch(/Model in levels/);
    expect(await call('get_guide', { topic: 'diagrams' })).toMatch(/# Drawing diagrams/);
    expect(await call('get_guide', { topic: 'documents' })).toMatch(/# Writing documents/);
    const { tools } = await client.listTools();
    const description = tools.find((t) => t.name === 'get_guide')!.description!;
    for (const p of PLAYBOOKS) expect(description).toContain(`"${p.name}"`);
    expect(description.length).toBeLessThan(4096);
  });

  it('offers every playbook as a prompt that carries its sentence and body', async () => {
    const { client } = await harness();
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual(PLAYBOOKS.map((p) => p.name));
    for (const p of PLAYBOOKS) {
      const { messages } = await client.getPrompt({ name: p.name, arguments: { details: 'Only the billing area.' } });
      expect(messages).toHaveLength(1);
      const text = (messages[0]!.content as { text: string }).text;
      expect(text).toContain(p.prompt);
      expect(text).toContain('Only the billing area.');
      expect(text).toContain(p.body);
    }
    const { messages } = await client.getPrompt({ name: PLAYBOOKS[0]!.name, arguments: {} });
    expect((messages[0]!.content as { text: string }).text).toMatch(/^[^\n]+\n\nFollow this ArchWeave playbook:/);
  });

  it('routes to the playbooks within the first 512 characters of the instructions', () => {
    expect(INSTRUCTIONS.length).toBeLessThan(4096);
    const start = INSTRUCTIONS.slice(0, 512);
    expect(start).toContain('get_guide');
    for (const p of PLAYBOOKS) expect(start).toContain(`"${p.name}"`);
  });

  it('get_model on an empty model names the two ways to start, and only there', async () => {
    const empty = await harness();
    const hint = (await empty.call('get_model')).hint;
    expect(hint).toMatch(/get_guide[\s\S]*"document-codebase"[\s\S]*"design-from-scratch"/);
    const full = await harness({ name: 'Shop', elements: [{ id: 'web', kind: 'app', name: 'Web app' }] });
    expect((await full.call('get_model')).hint).toBeUndefined();
  });
});

describe('drift between the texts and the server', () => {
  it('every backticked snake_case name in a playbook, guide or the instructions is a tool', async () => {
    const { client } = await harness();
    const tools = new Set((await client.listTools()).tools.map((t) => t.name));
    for (const [where, text] of AGENT_TEXTS) {
      for (const [, token] of text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) expect(tools, `${where} names \`${token}\``).toContain(token);
    }
  });

  it('every topic or playbook a text mentions exists', () => {
    const topics = new Set(['modeling', 'diagrams', 'documents', ...PLAYBOOKS.map((p) => p.name)]);
    for (const [where, text] of AGENT_TEXTS) {
      for (const [, name] of text.matchAll(/(?:topic|playbook) "([^"]+)"/g)) expect(topics, `${where} mentions "${name}"`).toContain(name);
    }
  });
});

describe('the plugin', () => {
  it('ships the same docker-compose.yml as the repository', () => {
    expect(fs.readFileSync(path.join(PLUGIN, 'skills/archweave-setup/templates/docker-compose.yml'))).toEqual(fs.readFileSync(path.join(ROOT, 'docker-compose.yml')));
  });

  it('carries the version of the package', () => {
    const { version } = JSON.parse(read(path.join(ROOT, 'package.json')));
    for (const manifest of ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json']) expect(JSON.parse(read(path.join(PLUGIN, manifest))).version, manifest).toBe(version);
    const marketplace = JSON.parse(read(path.join(ROOT, '.claude-plugin/marketplace.json')));
    expect(marketplace.plugins.map((p: { version: string }) => p.version)).toEqual([version]);
  });

  it('names the compose file in every compose command of the setup skill', () => {
    // A bare `docker compose` falls back to the repository's own compose file.
    const skill = read(path.join(PLUGIN, 'skills/archweave-setup/SKILL.md'));
    const commands = skill.match(/docker compose (?!version)[^`\n]*/g) ?? [];
    expect(commands.length).toBeGreaterThan(0);
    for (const command of commands) expect(command).toMatch(/^docker compose -f /);
  });

  it('ends its setup by offering every playbook prompt, as the README does', () => {
    const readme = read(path.join(ROOT, 'README.md'));
    for (const p of PLAYBOOKS) expect(readme).toContain(p.prompt);
    const skill = read(path.join(PLUGIN, 'skills/archweave-setup/SKILL.md'));
    for (const p of PLAYBOOKS) expect(skill, p.name).toContain(p.prompt);
  });

  it('holds only the setup skill', () => {
    // The plugin only installs ArchWeave into a repository; how to work with it comes from the server over MCP.
    // Do not add a skill that copies a playbook: it would drift from playbooks/ and duplicate the server's router and prompts.
    expect(fs.readdirSync(path.join(PLUGIN, 'skills'))).toEqual(['archweave-setup']);
  });
});
