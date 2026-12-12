import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { INSTRUCTIONS } from '../src/server/guide.ts';
import { createMcpServer } from '../src/server/mcp.ts';
import { Repo } from '../src/server/repo.ts';
import { Session } from '../src/server/session.ts';
import { StaleLinks } from '../src/server/stale.ts';
import { Store } from '../src/server/store.ts';
import { tempRepo, waitFor } from './helpers.ts';

const MODEL = {
  name: 'Shop',
  elements: [
    { id: 'customer', kind: 'actor', name: 'Customer' },
    { id: 'web', kind: 'app', name: 'Web app' },
    { id: 'api', kind: 'service', name: 'Order API' },
    { id: 'api-config', kind: 'data', name: 'API config', parentId: 'api' },
    { id: 'orders', kind: 'component', name: 'Orders', parentId: 'api', codeRefs: [{ path: './src/orders/service.ts' }] },
    { id: 'orders-db-adapter', kind: 'module', name: 'Orders DB adapter', parentId: 'orders' },
    { id: 'order', kind: 'data', name: 'Order', parentId: 'orders' },
    { id: 'billing', kind: 'component', name: 'Billing', parentId: 'api', codeRefs: [{ path: 'src/billing/' }] },
    { id: 'invoice', kind: 'data', name: 'Invoice', parentId: 'billing' },
    { id: 'db', kind: 'store', name: 'Orders DB' },
    { id: 'stripe', kind: 'external', name: 'Stripe' },
  ],
  relations: [
    { id: 'customer-uses-web', from: 'customer', to: 'web', label: 'browses' },
    { id: 'web-calls-orders', from: 'web', to: 'orders', kind: 'calls', dataIds: ['order'] },
    { id: 'web-calls-billing', from: 'web', to: 'billing', kind: 'calls' },
    { id: 'orders-calls-billing', from: 'orders', to: 'billing', kind: 'calls' },
    { id: 'adapter-writes-db', from: 'orders-db-adapter', to: 'db', kind: 'writes' },
    { id: 'billing-calls-stripe', from: 'billing', to: 'stripe', kind: 'calls' },
    { id: 'orders-produces-order', from: 'orders', to: 'order', kind: 'produces' },
  ],
};

interface Harness {
  store: Store;
  session: Session;
  client: Client;
  call(name: string, args?: Record<string, unknown>): Promise<any>;
}

const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

async function harness(options: { stale?: StaleLinks; repoDir?: string; model?: unknown } = {}): Promise<Harness> {
  const store = new Store({ model: options.model ?? MODEL });
  const session = new Session();
  const repo = new Repo(options.repoDir ?? tempRepo({}));
  const server = createMcpServer({ store, session, repo, stale: options.stale ?? new StaleLinks(repo), dataDir: path.join(repo.root, '.archweave'), version: 'test', uiUrl: 'http://localhost:9' });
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
  return { store, session, client, call };
}

describe('get_model', () => {
  it('lifts relations to the returned depth and merges them', async () => {
    const { call } = await harness();
    const outline = await call('get_model', { depth: 1 });
    expect(outline.elements.map((e: any) => e.id)).toEqual(['customer', 'web', 'api', 'db', 'stripe']);
    expect(outline.relations).toEqual([
      { id: 'customer-uses-web', from: 'customer', to: 'web', kind: 'uses', label: 'browses' },
      { from: 'web', to: 'api', count: 2, relationIds: ['web-calls-orders', 'web-calls-billing'], kinds: ['calls'] },
      { from: 'api', to: 'db', count: 1, relationIds: ['adapter-writes-db'], kinds: ['writes'] },
      { from: 'api', to: 'stripe', count: 1, relationIds: ['billing-calls-stripe'], kinds: ['calls'] },
    ]);
  });

  it('shows connections to outside neighbors of a scope', async () => {
    const { call } = await harness();
    const outline = await call('get_model', { scopeId: 'api', depth: 1 });
    expect(outline.elements.map((e: any) => e.id)).toEqual(['orders', 'billing']);
    expect(outline.neighbors.map((e: any) => e.id).sort()).toEqual(['db', 'stripe', 'web']);
    expect(outline.relations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'orders-calls-billing' }),
        expect.objectContaining({ id: 'web-calls-orders', from: 'web', to: 'orders' }),
        { from: 'orders', to: 'db', count: 1, relationIds: ['adapter-writes-db'], kinds: ['writes'] },
      ]),
    );
    expect(outline.relations).toHaveLength(5);
  });

  it('counts every kind including data and shows child and data counts', async () => {
    const { call } = await harness();
    const outline = await call('get_model', { depth: 1 });
    expect(outline.counts).toEqual({
      elements: 11,
      byKind: { actor: 1, app: 1, service: 1, component: 2, module: 1, store: 1, external: 1, data: 3 },
      relations: 7,
      flows: 0,
      diagrams: 0,
      documents: 0,
      decisions: {},
      requirements: {},
    });
    const api = outline.elements.find((e: any) => e.id === 'api');
    expect(api).toMatchObject({ childCount: 2, dataCount: 1 });
    expect(api.children).toBeUndefined();
    const deep = await call('get_model', { depth: 2 });
    const orders = deep.elements.find((e: any) => e.id === 'api').children.find((e: any) => e.id === 'orders');
    expect(orders).toMatchObject({ childCount: 1, dataCount: 1 });
  });
});

describe('get_context', () => {
  it('lists what the browser shows: children, lifted neighbors and threads among them', async () => {
    const { call, session } = await harness();
    session.setUi({ perspective: 'structure', scopeId: 'api' });
    const context = await call('get_context');
    expect(context.ui.visible).toEqual([
      expect.objectContaining({ id: 'web', neighbor: true }),
      expect.objectContaining({ id: 'orders' }),
      expect.objectContaining({ id: 'billing' }),
      expect.objectContaining({ id: 'db', neighbor: true }),
      expect.objectContaining({ id: 'stripe', neighbor: true }),
    ]);
    expect(context.ui.visible.find((e: any) => e.id === 'orders').neighbor).toBeUndefined();
    expect(context.ui.visibleRelations).toEqual(
      expect.arrayContaining([
        { from: 'web', to: 'orders', count: 1, relationIds: ['web-calls-orders'] },
        { from: 'orders', to: 'db', count: 1, relationIds: ['adapter-writes-db'] },
      ]),
    );
    expect(context.ui.visibleRelations).toHaveLength(5);
  });

  it('describes the data catalog by counts and groups when no structure is in focus', async () => {
    const { call, session } = await harness();
    session.setUi({ perspective: 'data', selectedElementIds: ['web'] });
    const context = await call('get_context');
    expect(context.ui.visible).toBeUndefined();
    expect(context.ui.dataView).toEqual({
      state: 'catalog',
      shows: expect.stringMatching(/compact card.*grouped by owner.*Nothing is in focus/),
      structures: 3,
      groups: [
        { owner: { id: 'api', name: 'Order API' }, count: 1 },
        { owner: { id: 'orders', name: 'Orders' }, count: 1 },
        { owner: { id: 'billing', name: 'Billing' }, count: 1 },
      ],
    });
  });

  it('describes the focused structure with its neighbors by direction and its users by verb', async () => {
    const { call, session, store } = await harness();
    store.apply(
      {
        elements: [
          { id: 'order', fields: [{ name: 'id', type: 'uuid' }, { name: 'invoice', type: 'Invoice', ref: 'invoice' }] },
          { id: 'invoice', fields: [{ name: 'config', type: 'API config', ref: 'api-config' }] },
        ],
        relations: [
          { id: 'order-references-invoice', from: 'order', to: 'invoice', kind: 'references' },
          { id: 'invoice-references-order', from: 'invoice', to: 'order', kind: 'references' },
          { id: 'billing-reads-order', from: 'billing', to: 'order', kind: 'reads' },
        ],
      },
      'agent',
    );
    session.setUi({ perspective: 'data', selectedElementIds: ['order'] });
    const { ui, selection } = await call('get_context');
    expect(ui.dataView).toEqual({
      state: 'focus',
      structure: expect.objectContaining({ id: 'order', name: 'Order', fields: [{ name: 'id', type: 'uuid' }, { name: 'invoice', type: 'Invoice', ref: 'invoice' }] }),
      references: [{ id: 'invoice', name: 'Invoice', via: ['field invoice', 'relation order-references-invoice'] }],
      referencedBy: [{ id: 'invoice', name: 'Invoice', via: ['relation invoice-references-order'] }],
      users: [
        { verb: 'carried', elements: [{ from: { id: 'web', name: 'Web app', kind: 'app' }, to: { id: 'orders', name: 'Orders', kind: 'component' }, relationId: 'web-calls-orders' }] },
        { verb: 'produces', elements: [{ id: 'orders', name: 'Orders', kind: 'component', relationId: 'orders-produces-order' }] },
        { verb: 'reads', elements: [{ id: 'billing', name: 'Billing', kind: 'component', relationId: 'billing-reads-order' }] },
      ],
    });
    expect(selection.elements[0].id).toBe('order');
  });

  it('says when the reported view is stale because no browser is connected', async () => {
    const { call, session } = await harness();
    session.setUi({ perspective: 'structure', scopeId: 'api' });
    const context = await call('get_context');
    expect(Date.parse(context.ui.reportedAt)).toBeGreaterThan(0);
    expect(context.browserConnected).toBe(false);
    expect(context.uiHint).toMatch(/No browser is connected; this is what the human last looked at .* ago/);

    const stop = session.subscribe(() => undefined);
    expect((await call('get_context')).uiHint).toBeUndefined();
    stop();
  });

  it('never moves the human-changes cursor backwards under concurrent calls', async () => {
    let entered = false;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const stale = {
      check: async () => {
        entered = true;
        await gate;
        return [];
      },
    } as unknown as StaleLinks;
    const { call, store, session } = await harness({ stale });
    store.apply({ summary: 'Human edit', elements: [{ id: 'web', summary: 'Storefront.' }] }, 'human');
    const slow = call('get_context');
    await waitFor(() => entered);
    const applied = await call('apply_changes', { summary: 'Agent edit', elements: [{ id: 'db', summary: 'Keeps orders.' }] });
    expect(session.agentCursor).toBe(applied.revision);
    release();
    await slow;
    expect(session.agentCursor).toBe(applied.revision);
  });

  it('lists at most the 20 most recent human changes and counts the older ones', async () => {
    const { call, store } = await harness();
    for (let i = 1; i <= 23; i++) store.apply({ summary: `Edit ${i}`, elements: [{ id: 'web', summary: `Version ${i}.` }] }, 'human');
    const context = await call('get_context');
    expect(context.humanChanges).toHaveLength(20);
    expect(context.humanChanges[0].summary).toBe('Edit 4');
    expect(context.humanChanges.at(-1).summary).toBe('Edit 23');
    expect(context.olderHumanChangesOmitted).toBe(3);
    store.apply({ summary: 'One more', elements: [{ id: 'web', summary: 'Last.' }] }, 'human');
    const again = await call('get_context');
    expect(again.humanChanges.map((e: { summary: string }) => e.summary)).toEqual(['One more']);
    expect(again).not.toHaveProperty('olderHumanChangesOmitted');
  });
});

describe('apply_changes', () => {
  it('validates without applying on dryRun', async () => {
    const { call, store } = await harness();
    const before = store.snapshot();
    const result = await call('apply_changes', { summary: 'Try', dryRun: true, elements: [{ kind: 'queue', name: 'Events' }] });
    expect(result).toMatchObject({ dryRun: true, created: { elements: ['events'] }, warnings: [] });
    expect(store.snapshot().model).toBe(before.model);
    expect(store.currentRevision).toBe(before.revision);
    await expect(call('apply_changes', { summary: 'Try', dryRun: true, relations: [{ from: 'web', to: 'ordrs' }] })).rejects.toThrow(/Did you mean `orders`/);
  });

  it('documents the list helpers and dry runs', async () => {
    const { client } = await harness();
    const { tools } = await client.listTools();
    const description = tools.find((t) => t.name === 'apply_changes')!.description!;
    for (const word of ['addCodeRefs', 'removeCodeRefs', 'setFields', 'removeFields', 'updateSteps', 'insertSteps', 'removeSteps', 'dryRun']) {
      expect(description).toContain(word);
    }
  });
});

describe('find_by_code', () => {
  it('matches stored refs written in another form of the same path', async () => {
    const repoDir = tempRepo({ 'src/orders/service.ts': '', 'src/billing/charge.ts': '' });
    const { call } = await harness({ repoDir });
    const found = await call('find_by_code', { paths: ['src/orders/service.ts', './src/billing/charge.ts'] });
    expect(found.elements.map((e: any) => e.id).sort()).toEqual(['billing', 'orders']);
    expect(found.unmatchedPaths).toEqual([]);
  });

  it('matches refs stored with an absolute path inside the repository', async () => {
    const repoDir = tempRepo({ 'src/orders/service.ts': 'export {};\n' });
    const model = { elements: [{ id: 'orders', kind: 'component', name: 'Orders', codeRefs: [{ path: `${repoDir}/src/orders/service.ts` }] }] };
    const { call } = await harness({ repoDir, model });
    for (const query of ['src/orders/service.ts', 'src/orders', `${repoDir}/src`]) {
      const found = await call('find_by_code', { paths: [query] });
      expect(found.elements.map((e: any) => e.id)).toEqual(['orders']);
      expect(found.codeLinks).toEqual({ ok: 1 });
    }
  });
});

describe('check_code_links', () => {
  it('lists built elements without code only for kinds that should have code', async () => {
    const { call, store } = await harness();
    store.apply({ elements: [{ id: 'planner', kind: 'agent', name: 'Planner', status: 'built' }, { id: 'events', kind: 'queue', name: 'Events', status: 'built' }] }, 'human');
    const report = await call('check_code_links');
    expect(report.builtWithoutCode.map((e: any) => e.id).sort()).toEqual(['api', 'api-config', 'invoice', 'order', 'orders-db-adapter', 'web']);
  });
});

describe('get_element', () => {
  it('lists each user of a data structure once, with every way it uses it', async () => {
    const { call } = await harness();
    const order = await call('get_element', { id: 'order' });
    expect(order.usedBy).toEqual([
      { id: 'web', name: 'Web app', kind: 'app', via: ['carried by web-calls-orders'] },
      { id: 'orders', name: 'Orders', kind: 'component', via: ['carried by web-calls-orders', 'produces'] },
    ]);
  });
});

describe('guide', () => {
  it('answers the questions agents ran into', async () => {
    const { call, client } = await harness();
    const guide = await call('get_guide');
    expect(client.getInstructions()).not.toContain('Model in levels');
    expect(guide).toMatch(/topic "diagrams"/);
    expect(guide).toMatch(/Relations have no name/);
    expect(guide).toMatch(/<from>-<kind>-<to>/);
    expect(guide).toMatch(/owned by the store/);
    expect(guide).toMatch(/dotted names/);
    expect(guide).toMatch(/free text/);
    expect(guide).toMatch(/more than about a dozen/);
    expect(guide).toMatch(/addCodeRefs/);
    expect(guide).toMatch(/A `symbol` must literally occur, as an identifier, within `startLine`\.\.`endLine`/);
    expect(guide).toMatch(/registered by a string name, such as routes .* give the line range without a `symbol`/);
    expect(guide).toMatch(/`check_code_links` with `repair: true` re-anchors/);
    expect(guide).toMatch(/re-send it without its digest in `addCodeRefs`/);
  });

  it('documents repair, the new reasons and the narrower selectors in the tool descriptions', async () => {
    const { client } = await harness();
    const { tools } = await client.listTools();
    const describe = (name: string) => tools.find((t) => t.name === name)!;
    expect(describe('check_code_links').description).toMatch(/moved.*suggestion[\s\S]*changed[\s\S]*repair: true/);
    expect(Object.keys((describe('check_code_links').inputSchema as any).properties)).toEqual(['scopeId', 'repair']);
    expect(describe('find_by_code').description).toMatch(/`check` is "ok", "moved"/);
    expect(describe('apply_changes').description).toMatch(/\[\{path, symbol\?, startLine\?\}\]/);
    expect(describe('apply_changes').description).toMatch(/actor, external, system/);
  });
});

describe('diagrams', () => {
  const CHECKOUT = {
    id: 'checkout',
    name: 'Checkout',
    summary: 'How an order is paid.',
    shapes: [
      { id: 'backend', kind: 'group', text: 'Backend' },
      { id: 'orders-box', parent: 'backend', link: { type: 'element', id: 'orders' } },
      { id: 'pay', parent: 'backend', text: 'Payments', tone: 'blue' },
      { id: 'buyer', kind: 'actor', text: 'Buyer' },
    ],
    connectors: [{ id: 'buys', from: 'buyer', to: 'orders-box', label: 'places order' }, { from: 'orders-box', to: 'pay', line: 'dashed' }],
  };

  async function drawn() {
    const h = await harness();
    const result = await h.call('apply_changes', { summary: 'Draw checkout', diagrams: [CHECKOUT] });
    return { ...h, result };
  }

  it('arranges a diagram sent without positions and answers with its lints', async () => {
    const { result, store } = await drawn();
    expect(result.created.diagrams).toEqual(['checkout']);
    expect(result.diagrams).toEqual([{ id: 'checkout', lints: [] }]);
    const diagram = store.snapshot().model.diagrams[0]!;
    expect(diagram.shapes.every((s) => s.x % 8 === 0 && s.y % 8 === 0)).toBe(true);
    expect(store.journal().at(-1)).toMatchObject({ actor: 'agent', summary: 'Draw checkout' });
  });

  it('seeds on a dry run without applying anything', async () => {
    const { call, store } = await harness();
    const result = await call('apply_changes', { summary: 'Try', dryRun: true, diagrams: [{ id: 'try', name: 'Try', seed: ['web', 'orders'] }] });
    expect(result).toMatchObject({ dryRun: true, created: { diagrams: ['try'] } });
    expect(store.snapshot().model.diagrams).toEqual([]);
    await expect(call('apply_changes', { summary: 'Try', diagrams: [{ id: 'try', name: 'Try', seed: ['ordrs'] }] })).rejects.toThrow(/unknown element `ordrs`\. Did you mean `orders`\?/);
  });

  it('reads a diagram as an outline with nesting, live names, set styles and lints', async () => {
    const { call } = await drawn();
    const outline = await call('get_element', { id: 'checkout' });
    expect(outline).toMatchObject({ type: 'diagram', id: 'checkout', name: 'Checkout', direction: 'down', counts: { shapes: 4, connectors: 2 }, lints: [] });
    const backend = outline.shapes.find((s: any) => s.id === 'backend');
    expect(backend.children.map((s: any) => s.id)).toEqual(['orders-box', 'pay']);
    expect(backend.children[0]).toEqual({
      id: 'orders-box',
      kind: 'box',
      label: 'Orders',
      link: { type: 'element', id: 'orders', name: 'Orders', kind: 'component', status: 'built' },
      at: expect.any(Array),
    });
    expect(backend.children[1]).toMatchObject({ label: 'Payments', tone: 'blue' });
    expect(outline.connectors).toEqual([
      { id: 'buys', from: 'buyer', to: 'orders-box', label: 'places order' },
      { id: 'orders-box-to-pay', from: 'orders-box', to: 'pay', line: 'dashed' },
    ]);
    expect(await call('get_element', { id: 'orders' })).toMatchObject({ diagrams: [{ id: 'checkout', name: 'Checkout' }] });
    await expect(call('get_element', { id: 'checkot' })).rejects.toThrow(/Did you mean `checkout`/);
  });

  it('lists diagrams in the model outline and finds them by shape text', async () => {
    const { call } = await drawn();
    const outline = await call('get_model', {});
    expect(outline.diagrams).toEqual([{ id: 'checkout', name: 'Checkout', summary: 'How an order is paid.', shapes: 4 }]);
    expect(outline.counts.diagrams).toBe(1);
    expect(await call('search', { query: 'payments' })).toEqual([{ type: 'diagram', id: 'checkout', name: 'Checkout', summary: 'How an order is paid.', shapes: 4, matchedIn: ['shapes'] }]);
    expect(await call('search', { query: 'payments', kinds: ['component'] })).toEqual([]);
  });

  it('gives the open diagram and the selected shapes in full in get_context', async () => {
    const { call, session } = await drawn();
    session.setUi({ perspective: 'diagrams', diagramId: 'checkout', selectedShapeIds: ['orders-box', 'buys'] });
    const context = await call('get_context');
    expect(context.ui.diagram).toMatchObject({ id: 'checkout', counts: { shapes: 4 } });
    expect(context.selection.shapes).toEqual([expect.objectContaining({ id: 'orders-box', parent: 'backend', link: { type: 'element', id: 'orders', kind: 'component', name: 'Orders', status: 'built', parentId: 'api' } })]);
    expect(context.selection.connectors).toEqual([{ id: 'buys', from: 'buyer', to: 'orders-box', label: 'places order' }]);
    expect(context.hint).toBeUndefined();
    session.setUi({ perspective: 'diagrams' });
    expect((await call('get_context')).ui.diagrams).toEqual([expect.objectContaining({ id: 'checkout', shapes: 4 })]);
  });

  it('opens a diagram and highlights shapes with focus_ui, checking the ids', async () => {
    const { call, session } = await drawn();
    const sent: unknown[] = [];
    session.subscribe((e) => e.event === 'focus' && sent.push(e.data));
    await call('focus_ui', { diagramId: 'checkout', shapeIds: ['pay'], message: 'Here' });
    expect(sent).toEqual([{ elementIds: [], perspective: 'diagrams', diagramId: 'checkout', shapeIds: ['pay'], message: 'Here' }]);
    await expect(call('focus_ui', { diagramId: 'checkout', shapeIds: ['payy'] })).rejects.toThrow(/unknown shape or connector `payy`\. Did you mean `pay`\?/);
    await expect(call('focus_ui', { diagramId: 'chekout' })).rejects.toThrow(/unknown diagram `chekout`\. Did you mean `checkout`\?/);
    await expect(call('focus_ui', { shapeIds: ['pay'] })).rejects.toThrow(/`shapeIds` needs `diagramId`/);
  });

  it('renders a diagram as a PNG image block followed by its lints', async () => {
    const { client } = await drawn();
    const result = (await client.callTool({ name: 'render_diagram', arguments: { id: 'checkout', theme: 'dark' } })) as { content: any[]; structuredContent?: unknown };
    expect(result.content.map((c) => c.type)).toEqual(['image', 'text']);
    expect(result.structuredContent).toBeUndefined();
    const png = Buffer.from(result.content[0].data, 'base64');
    expect(result.content[0].mimeType).toBe('image/png');
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(Math.max(png.readUInt32BE(16), png.readUInt32BE(20))).toBeLessThanOrEqual(1568);
    expect(JSON.parse(result.content[1].text)).toMatchObject({ id: 'checkout', lints: [] });
    const missing = (await client.callTool({ name: 'render_diagram', arguments: { id: 'checkot' } })) as { isError?: boolean; content: { text: string }[] };
    expect(missing.isError).toBe(true);
    expect(missing.content[0]!.text).toMatch(/Did you mean `checkout`/);
  });

  it('serves two guide topics and keeps the instructions short enough for every client', async () => {
    const { call, client } = await harness();
    expect(await call('get_guide')).toMatch(/Model in levels/);
    const diagrams = await call('get_guide', { topic: 'diagrams' });
    for (const word of ['promote', 'setShapes', 'arrange', 'seed', 'render_diagram', 'focus_ui', 'cylinder', 'tone', 'fromSide']) expect(diagrams).toContain(word);
    expect(diagrams.length).toBeLessThan(9000);
    expect(INSTRUCTIONS.length).toBeLessThan(4096);
    expect(client.getInstructions()).toBe(INSTRUCTIONS);
    expect(INSTRUCTIONS.slice(0, 512)).toMatch(/get_guide[\s\S]*"modeling"[\s\S]*"diagrams"/);
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === 'get_guide')!.description).toMatch(/"modeling"[\s\S]*"diagrams"/);
    expect(tools.find((t) => t.name === 'apply_changes')!.description).toMatch(/get_guide with topic "diagrams"/);
  });
});

describe('publish_documents', () => {
  it('writes the pages to published/ in the data directory without changing the model', async () => {
    const repoDir = tempRepo({});
    const model = { ...MODEL, documents: [{ id: 'guide', name: 'Guide', blocks: [{ id: 'b-1', md: 'The [order API](archweave:element/api).' }] }] };
    const { call, store, client } = await harness({ repoDir, model });
    expect(await call('publish_documents')).toEqual({ folder: '.archweave/published', pages: 1, files: ['published/_index.md', 'published/guide.md'] });
    expect(fs.readFileSync(path.join(repoDir, '.archweave', 'published', 'guide.md'), 'utf8')).toContain('The order API.');
    expect(await call('publish_documents', { document: 'guide' })).toMatchObject({ pages: 1 });
    await expect(call('publish_documents', { document: 'guid' })).rejects.toThrow(/Unknown document `guid`\. Did you mean `guide`\?/);
    expect(store.currentRevision).toBe(0);
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === 'publish_documents')!.description).toMatch(/published\/[\s\S]*_index\.md[\s\S]*Does not change the model/);
    expect(await call('get_guide', { topic: 'documents' })).toMatch(/## Publishing[\s\S]*publish_documents/);
  });
});

describe('decisions', () => {
  const DECISIONS = [
    { id: 'sqlite', title: 'Store orders in SQLite', status: 'decided', about: ['db'], context: 'Postgres or SQLite.', outcome: 'SQLite: one file.', author: 'human', createdAt: '2026-12-01T09:00:00Z', decidedAt: '2026-12-02T09:00:00Z' },
    { id: 'mysql', title: 'Store orders in MySQL', status: 'superseded', supersededBy: 'sqlite', about: ['db'], author: 'human', createdAt: '2026-11-01T09:00:00Z' },
    { id: 'retries', title: 'Retry failed payments?', status: 'assumed', about: ['billing'], outcome: 'Three times.', author: 'agent', createdAt: '2026-12-03T09:00:00Z' },
    { id: 'api-style', title: 'REST or GraphQL for the order API?', about: ['api'], author: 'agent', createdAt: '2026-12-04T09:00:00Z' },
    { id: 'english', title: 'English only', status: 'decided', author: 'human', createdAt: '2026-11-05T09:00:00Z', decidedAt: '2026-11-05T09:00:00Z' },
  ];
  const withDecisions = () => harness({ model: { ...MODEL, decisions: DECISIONS, documents: [{ id: 'adr', name: 'ADR', blocks: [{ id: 'b-1', md: 'See [SQLite](archweave:decision/sqlite).' }] }] } });
  const ids = (list: { id: string }[]) => list.map((d) => d.id);

  it('records decisions through apply_changes', async () => {
    const { call, store } = await harness();
    const result = await call('apply_changes', { summary: 'Ask about storage', decisions: [{ title: 'Which database?', about: ['db'], context: 'Postgres or SQLite.' }] });
    expect(result.created.decisions).toEqual(['which-database']);
    expect(store.snapshot().model.decisions[0]).toMatchObject({ status: 'open', author: 'agent' });
    await expect(call('apply_changes', { summary: 'Bad', decisions: [{ title: 'X', about: ['ordrs'] }] })).rejects.toThrow(/decision `x`: unknown element `ordrs` in `about`\. Did you mean `orders`\?/);
  });

  it('lists decisions by element, inside it, status and text, with counts', async () => {
    const { call } = await withDecisions();
    const all = await call('list_decisions');
    expect(ids(all.decisions)).toEqual(['api-style', 'retries', 'sqlite', 'english', 'mysql']);
    expect(all.counts).toEqual({ decided: 2, superseded: 1, assumed: 1, open: 1 });
    expect(all.decisions[2]).toEqual({ id: 'sqlite', title: 'Store orders in SQLite', status: 'decided', about: [{ id: 'db', name: 'Orders DB' }], context: 'Postgres or SQLite.', outcome: 'SQLite: one file.', author: 'human', decidedAt: '2026-12-02T09:00:00Z' });
    expect(ids((await call('list_decisions', { about: 'api' })).decisions)).toEqual(['api-style', 'retries']);
    expect(ids((await call('list_decisions', { about: 'api', includeInside: false })).decisions)).toEqual(['api-style']);
    const active = await call('list_decisions', { status: ['open', 'assumed'] });
    expect(ids(active.decisions)).toEqual(['api-style', 'retries']);
    expect(active.counts.decided).toBe(2);
    expect(ids((await call('list_decisions', { query: 'one FILE' })).decisions)).toEqual(['sqlite']);
    await expect(call('list_decisions', { about: 'bilng' })).rejects.toThrow(/Unknown element `bilng`\. Did you mean `billing`\?/);
  });

  it('returns a decision in full and the decisions binding an element', async () => {
    const { call } = await withDecisions();
    expect(await call('get_element', { id: 'sqlite' })).toMatchObject({
      type: 'decision',
      id: 'sqlite',
      about: [{ id: 'db', name: 'Orders DB', kind: 'store' }],
      context: 'Postgres or SQLite.',
      supersedes: [{ id: 'mysql', title: 'Store orders in MySQL' }],
      documents: [{ id: 'adr', name: 'ADR', blockIds: ['b-1'] }],
    });
    expect((await call('get_element', { id: 'mysql' })).supersededBy).toEqual({ id: 'sqlite', title: 'Store orders in SQLite' });
    const billing = await call('get_element', { id: 'billing' });
    expect(billing.decisions).toEqual([
      { id: 'retries', title: 'Retry failed payments?', status: 'assumed' },
      { id: 'api-style', title: 'REST or GraphQL for the order API?', status: 'open', on: 'api' },
      { id: 'english', title: 'English only', status: 'decided', projectWide: true },
    ]);
    expect(billing.decisionsInside).toBeUndefined();
    expect((await call('get_element', { id: 'api' })).decisionsInside).toBe(1);
    await expect(call('get_element', { id: 'sqlit' })).rejects.toThrow(/Did you mean `sqlite`\?/);
  });

  it('shows open decisions in get_context and the selected one in the decisions perspective', async () => {
    const { call, session } = await withDecisions();
    const context = await call('get_context');
    expect(context.openDecisions).toEqual([
      { id: 'api-style', title: 'REST or GraphQL for the order API?', status: 'open', about: [{ id: 'api', name: 'Order API' }], author: 'agent' },
      { id: 'retries', title: 'Retry failed payments?', status: 'assumed', about: [{ id: 'billing', name: 'Billing' }], outcome: 'Three times.', author: 'agent' },
    ]);
    session.setUi({ perspective: 'decisions', decisionId: 'sqlite', decisionAbout: 'db' });
    const decisions = await call('get_context');
    expect(decisions.ui.decision).toMatchObject({ type: 'decision', id: 'sqlite', outcome: 'SQLite: one file.' });
    expect(decisions.ui.decisionFilter).toEqual({ id: 'db', name: 'Orders DB', kind: 'store' });
    expect(decisions.hint).toBeUndefined();
  });

  it('finds decisions with search and counts them in get_model', async () => {
    const { call } = await withDecisions();
    expect(await call('search', { query: 'sqlite' })).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'decision', id: 'sqlite', status: 'decided' })]));
    expect((await call('search', { query: 'sqlite', kinds: ['store'] })).some((r: { type?: string }) => r.type === 'decision')).toBe(false);
    expect((await call('get_model')).counts.decisions).toEqual({ decided: 2, superseded: 1, assumed: 1, open: 1 });
  });

  it('opens a decision with focus_ui', async () => {
    const { call, session } = await withDecisions();
    const sent: unknown[] = [];
    session.subscribe((e) => e.event === 'focus' && sent.push(e.data));
    await call('focus_ui', { decisionId: 'sqlite' });
    expect(sent).toEqual([{ elementIds: [], decisionId: 'sqlite', perspective: 'decisions' }]);
    await expect(call('focus_ui', { decisionId: 'sqlit' })).rejects.toThrow(/unknown decision `sqlit`\. Did you mean `sqlite`\?/);
  });

  it('tells the agent about decisions in the guide and the instructions', async () => {
    const { call } = await harness();
    expect(await call('get_guide')).toMatch(/## Decisions and questions[\s\S]*list_decisions[\s\S]*supersededBy/);
    expect(INSTRUCTIONS).toMatch(/## Always\n- Design questions[^\n]*list_decisions/);
  });
});

describe('requirements across UI and MCP', () => {
  it('lets either actor accept or reopen a requirement and settle a linked decision', async () => {
    const { call, store } = await harness();
    store.apply({ requirements: [{ id: 'retain', title: 'Retain invoices', about: ['billing'] }], decisions: [{ id: 'archive', title: 'Archive invoices?' }] }, 'human');
    await call('apply_changes', {
      summary: 'Accept retention and choose archival',
      requirements: [{ id: 'retain', status: 'accepted', addAbout: ['db'], addDecisions: ['archive'] }],
      decisions: [{ id: 'archive', status: 'decided', outcome: 'Archive invoices.' }],
    });
    expect(await call('get_element', { id: 'retain' })).toMatchObject({
      type: 'requirement', status: 'accepted', author: 'human', about: [{ id: 'billing' }, { id: 'db' }],
      decisions: [{ id: 'archive', status: 'decided' }],
    });
    expect((await call('get_element', { id: 'archive' })).requirements).toMatchObject([{ id: 'retain' }]);
    store.apply({ requirements: [{ id: 'retain', status: 'proposed' }] }, 'human');
    expect((await call('list_requirements')).counts).toEqual({ proposed: 1 });
    await call('apply_changes', { summary: 'Revisit archival', decisions: [{ id: 'archive', status: 'open' }], requirements: [{ id: 'retain', removeDecisions: ['archive'] }] });
    expect((await call('get_element', { id: 'retain' })).decisions).toEqual([]);
  });

  it('finds scoped constraints, resolves overlapping ids and reports the selection', async () => {
    const { call, session } = await harness();
    await call('apply_changes', {
      summary: 'Model constraints',
      requirements: [
        { id: 'privacy', title: 'Keep customer records private', status: 'accepted' },
        { id: 'api', title: 'Limit API response time', about: ['api'] },
        { id: 'double-charge', title: 'Never charge twice', about: ['billing'], description: 'Retries use an idempotency key.' },
      ],
    });
    expect((await call('get_model')).counts.requirements).toEqual({ accepted: 1, proposed: 2 });
    expect((await call('get_element', { id: 'api', type: 'requirement' })).title).toBe('Limit API response time');
    const api = await call('get_element', { id: 'api' });
    expect(api.requirementsInside).toBe(1);
    expect(api.requirements).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'privacy', projectWide: true })]));
    expect((await call('get_element', { id: 'billing' })).requirements).toHaveLength(3);
    expect((await call('list_requirements', { about: 'api', query: 'billing IDempotency' })).requirements).toMatchObject([{ id: 'double-charge' }]);
    expect((await call('list_requirements', { about: 'api', includeInside: false })).requirements).toMatchObject([{ id: 'api' }]);
    expect((await call('list_requirements', { status: ['accepted'] })).requirements).toMatchObject([{ id: 'privacy' }]);
    await expect(call('list_requirements', { about: 'unknown' })).rejects.toThrow(/Unknown element/);
    expect(await call('search', { query: 'idempotency' })).toMatchObject([{ type: 'requirement', id: 'double-charge' }]);
    const sent: unknown[] = [];
    session.subscribe((e) => e.event === 'focus' && sent.push(e.data));
    await call('focus_ui', { requirementId: 'double-charge' });
    expect(sent).toEqual([{ elementIds: [], perspective: 'requirements', requirementId: 'double-charge' }]);
    session.setUi({ perspective: 'requirements', requirementId: 'double-charge', requirementAbout: 'api' });
    const context = await call('get_context');
    expect(context.hint).toBeUndefined();
    expect(context.ui).toMatchObject({ requirement: { id: 'double-charge' }, requirementFilter: { id: 'api' } });
  });

  it('keeps the fixed and live lists in a document in sync with MCP changes', async () => {
    const { call } = await harness();
    await call('apply_changes', {
      summary: 'Document constraints',
      decisions: [{ id: 'retry', title: 'Use request keys', status: 'decided' }],
      requirements: [{ id: 'charge', title: 'Never charge twice', about: ['billing'], decisions: ['retry'] }],
      documents: [{ id: 'spec', name: 'Spec', insertBlocks: [{ blocks: [
        { embed: { item: { type: 'decisions', ids: ['retry'] } } },
        { embed: { item: { type: 'requirements', filter: { about: 'api', statuses: ['accepted'] } } } },
      ] }] }],
    });
    const doc = await call('get_document', { id: 'spec' });
    expect(doc.markdown).toContain('archweave:requirements?about=api&statuses=accepted');
    expect(doc.markdown).toContain('archweave:decisions?ids=retry');
    const read = () => call('export', { format: 'markdown', document: 'spec' });
    expect(await read()).not.toContain('Never charge twice');
    await call('apply_changes', { summary: 'Adopt the rule', requirements: [{ id: 'charge', status: 'accepted' }] });
    expect(await read()).toContain('Never charge twice');
    expect(await read()).toContain('Use request keys');
  });
});
