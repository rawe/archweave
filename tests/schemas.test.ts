import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createMcpServer } from '../src/server/mcp.ts';
import { Persistence } from '../src/server/persistence.ts';
import { Repo } from '../src/server/repo.ts';
import { Session } from '../src/server/session.ts';
import { StaleLinks } from '../src/server/stale.ts';
import { Store } from '../src/server/store.ts';
import { tempDir, tempRepo, waitFor } from './helpers.ts';

const open: Persistence[] = [];
const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
  await Promise.all(open.splice(0).map((p) => p.close()));
});

async function boot(dataDir: string) {
  const logs: string[] = [];
  const persistence = new Persistence(dataDir, { debounceMs: 10, defaultName: 'shop', log: (m) => logs.push(m) });
  open.push(persistence);
  const store = new Store({ ...(await persistence.load()), log: (m) => logs.push(m) });
  persistence.attach(store);
  return { persistence, store, logs };
}

async function agent(store: Store) {
  const repo = new Repo(tempRepo({}));
  const server = createMcpServer({ store, session: new Session(), repo, stale: new StaleLinks(repo), dataDir: path.join(repo.root, '.archweave'), version: 'test', uiUrl: 'http://localhost:9' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  await client.connect(clientSide);
  clients.push(client);
  return async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
    if (result.isError) throw new Error(result.content[0]!.text);
    return JSON.parse(result.content[0]!.text);
  };
}

const ORDER = { id: 'order', name: 'Order' };

describe('schemas', () => {
  it('reads the same schema back from a relation and a flow step after saving', async () => {
    const dir = tempDir();
    const first = await boot(dir);
    first.store.apply(
      {
        summary: 'Seed',
        elements: [
          { id: 'web', kind: 'app', name: 'Web' },
          { id: 'api', kind: 'service', name: 'API' },
          { id: 'order', kind: 'schema', name: 'Order', parentId: 'api', format: 'json', fields: [{ name: 'id', type: 'uuid' }] },
        ],
        relations: [{ id: 'web-calls-api', from: 'web', to: 'api', kind: 'calls', schemaIds: ['order'] }],
        flows: [{ id: 'place-order', name: 'Place order', steps: [{ from: 'web', to: 'api', label: 'POST /orders', schemaIds: ['order'] }] }],
      },
      'agent',
    );
    await first.persistence.close();

    const stored = fs.readFileSync(path.join(dir, 'model.json'), 'utf8');
    expect(stored).toContain('"kind": "schema"');
    expect(stored).not.toMatch(/"dataIds"|"kind": "data"/);

    const second = await boot(dir);
    const { relations, flows } = second.store.snapshot().model;
    expect(relations.find((r) => r.id === 'web-calls-api')!.schemaIds).toEqual(['order']);
    expect(flows.find((f) => f.id === 'place-order')!.steps[0]!.schemaIds).toEqual(['order']);

    const call = await agent(second.store);
    expect((await call('get_element', { id: 'web-calls-api' })).schemas).toEqual([expect.objectContaining(ORDER)]);
    expect((await call('get_element', { id: 'place-order' })).steps[0].schemas).toEqual([expect.objectContaining(ORDER)]);
    expect((await call('get_element', { id: 'web' })).schemas).toEqual([expect.objectContaining({ ...ORDER, via: 'carried by web-calls-api' })]);
    const outline = await call('get_model', { includeSchemas: true });
    expect(outline.elements.find((e: { id: string }) => e.id === 'api')).toMatchObject({ schemaCount: 1 });
  });

  it('reads a model.json from an older version that arrives while the server runs', async () => {
    const dir = tempDir();
    const { store, logs } = await boot(dir);
    fs.writeFileSync(
      path.join(dir, 'model.json'),
      JSON.stringify({
        version: 1,
        name: 'Shop',
        elements: [
          { id: 'web', kind: 'app', name: 'Web' },
          { id: 'order', kind: 'data', name: 'Order' },
        ],
        relations: [{ id: 'web-reads-order', from: 'web', to: 'order', kind: 'reads', dataIds: ['order'] }],
      }),
    );

    await waitFor(() => store.snapshot().model.elements.length === 2);
    const { elements, relations } = store.snapshot().model;
    expect(elements.find((e) => e.id === 'order')!.kind).toBe('schema');
    expect(relations[0]!.schemaIds).toEqual(['order']);
    expect(logs.join('\n')).toMatch(/model\.json from an older version: 1 element of kind data → schema, 1 list dataIds → schemaIds/);
  });
});
