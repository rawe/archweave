import { describe, expect, it } from 'vitest';
import { Store } from '../../src/server/store.ts';
import type { Layout, Model } from '../../src/shared/model.ts';
import { applyLocal, type PlainChangeSet } from '../../src/web/state/apply.ts';

/** The browser's optimistic apply must land where the server does for every plain patch the UI sends. */
const SEED = {
  elements: [
    { id: 'api', kind: 'service', name: 'API' },
    { id: 'checkout', kind: 'component', name: 'Checkout', parentId: 'api', codeRefs: [{ path: 'src/checkout.ts', startLine: 3 }] },
    { id: 'db', kind: 'store', name: 'DB' },
    { id: 'order', kind: 'data', name: 'Order', fields: [{ name: 'id', type: 'uuid' }] },
    { id: 'line', kind: 'data', name: 'Line', fields: [{ name: 'order', type: 'Order', ref: 'order' }] },
  ],
  relations: [{ id: 'checkout-writes-db', from: 'checkout', to: 'db', kind: 'writes', dataIds: ['order'] }],
  flows: [{ id: 'buy', name: 'Buy', steps: [{ from: 'checkout', to: 'db', label: 'save', dataIds: ['order'] }] }],
  diagrams: [
    {
      id: 'map',
      name: 'Map',
      shapes: [
        { id: 'zone', kind: 'group', text: 'Zone', x: 0, y: 0, w: 400, h: 200 },
        { id: 'api', link: { type: 'element', id: 'api' }, parent: 'zone', x: 16, y: 40, w: 120, h: 48 },
        { id: 'pay', text: 'Pay', link: { type: 'element', id: 'checkout' }, parent: 'zone', x: 200, y: 40, w: 120, h: 48, tone: 'blue' },
        { id: 'buy', kind: 'pill', link: { type: 'flow', id: 'buy' }, x: 0, y: 240, w: 120, h: 48 },
        { id: 'more', link: { type: 'diagram', id: 'detail' }, x: 200, y: 240, w: 120, h: 48 },
      ],
      connectors: [
        { id: 'api-to-pay', from: 'api', to: 'pay' },
        { id: 'pay-to-buy', from: 'pay', to: 'buy', label: 'runs', line: 'dashed' },
      ],
    },
    { id: 'detail', name: 'Detail' },
  ],
  documents: [
    {
      id: 'guide',
      name: 'Guide',
      blocks: [
        { id: 'b-head', md: '# Checkout' },
        { id: 'b-text', md: 'The [API](archweave:element/api) saves the order. The API is fast.', sources: [{ type: 'element', id: 'db' }] },
        { id: 'b-flow', embed: { item: { type: 'flow', id: 'buy' }, view: 'steps' } },
      ],
    },
    { id: 'child', name: 'Child', parent: 'guide', order: 1 },
  ],
  requirements: [
    { id: 'durable', title: 'No lost orders', about: ['db', 'checkout'], decisions: ['use-sqlite'], author: 'agent', createdAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:00:00.000Z' },
  ],
  decisions: [
    { id: 'use-sqlite', title: 'Use SQLite', status: 'decided', about: ['db', 'checkout'], author: 'human', createdAt: '2026-12-01T09:00:00.000Z', decidedAt: '2026-12-01T09:00:00.000Z' },
    { id: 'use-mysql', title: 'Use MySQL', status: 'superseded', supersededBy: 'use-sqlite', about: ['db'], author: 'human', createdAt: '2026-11-01T09:00:00.000Z' },
    { id: 'retries', title: 'Retry payments?', status: 'assumed', about: ['api'], outcome: 'Three times.', author: 'agent', createdAt: '2026-12-02T09:00:00.000Z' },
  ],
};
const NOW = new Date('2026-12-08T10:00:00.000Z');
const LAYOUT = { 'structure:root': { api: { x: 0, y: 0 }, db: { x: 300, y: 0 } }, 'structure:api': { checkout: { x: 10, y: 10 } } };

/** Change sets as sent over the wire, so list entries may leave out what the schema defaults. */
const CASES: [string, PlainChangeSet][] = ([
  ['renames the model', { model: { name: 'Shop', description: 'A shop.' } }],
  ['creates an element inside a scope', { elements: [{ kind: 'component', name: 'Billing Engine', parentId: 'api', summary: 'Charges.' }] }],
  ['creates an element with a given id and status', { elements: [{ id: 'cache', kind: 'store', name: 'Cache', status: 'built', tags: ['redis'] }] }],
  ['patches only the given fields', { elements: [{ id: 'checkout', name: 'Checkout flow', technology: 'TS' }] }],
  ['moves an element to the top level', { elements: [{ id: 'checkout', parentId: null }] }],
  ['replaces the code ref list', { elements: [{ id: 'checkout', codeRefs: [{ path: 'src/checkout.ts', startLine: 3 }, { path: 'src/cart.ts', symbol: 'Cart', note: 'cart' }] }] }],
  ['replaces the field list', { elements: [{ id: 'order', fields: [{ name: 'id', type: 'uuid' }, { name: 'lines', type: 'Line[]', ref: 'line', optional: true }] }] }],
  ['creates a relation with a generated id', { relations: [{ from: 'api', to: 'db', kind: 'reads', label: 'loads' }] }],
  ['patches a relation', { relations: [{ id: 'checkout-writes-db', label: 'saves', dataIds: [], technology: 'SQL', codeRefs: [{ path: 'src/db.ts' }] }] }],
  ['creates a flow', { flows: [{ name: 'Refund', summary: 'Money back.', steps: [{ from: 'api', to: 'db', label: 'refund' }] }] }],
  ['replaces the step list', { flows: [{ id: 'buy', steps: [{ from: 'api', to: 'checkout', label: 'start' }, { from: 'checkout', to: 'db', label: 'save', codeRefs: [{ path: 'src/db.ts', startLine: 1 }] }] }] }],
  ['removes an element with its descendants, relations, steps and positions', { remove: { elements: ['api'] } }],
  ['removes a relation and a flow', { remove: { relations: ['checkout-writes-db'], flows: ['buy'] } }],
  ['removes a data structure that others reference', { remove: { elements: ['order'] } }],
  ['sets and clears positions', { layout: { 'structure:root': { api: null, db: { x: 1, y: 2 } }, data: { order: { x: 5, y: 6 } } } }],
  ['creates and positions in one change set', { elements: [{ id: 'queue', kind: 'queue', name: 'Queue' }], layout: { 'structure:root': { queue: { x: 9, y: 9 } } } }],
  ['fills defaults of list entries', { elements: [{ id: 'order', fields: [{ name: 'note' }] }] }],
  [
    'creates a diagram with geometry',
    {
      diagrams: [
        {
          name: 'Checkout overview',
          summary: 'Who talks to whom.',
          direction: 'right',
          shapes: [{ text: 'Shopper', kind: 'actor', x: 0.04, y: 10, w: 80, h: 100 }, { link: { type: 'element', id: 'db' }, x: 200, y: 10, w: 120.26, h: 48, fill: 'tint' }],
          connectors: [{ from: 'shopper', to: 'db', label: 'asks', ends: 'both' }],
        },
      ],
    },
  ],
  ['creates a diagram without geometry', { diagrams: [{ name: 'Sketch', setShapes: [{ text: 'First\nstep' }, { link: { type: 'element', id: 'api' } }, { kind: 'group' }, { text: 'Placed', x: 40, y: 40 }], setConnectors: [{ from: 'first-step', to: 'api' }] }] }],
  ['creates an element and a shape that links to it', { elements: [{ id: 'mailer', kind: 'service', name: 'Mailer' }], diagrams: [{ id: 'detail', setShapes: [{ link: { type: 'element', id: 'mailer' } }] }] }],
  ['patches shapes', { diagrams: [{ id: 'map', name: 'City map', setShapes: [{ id: 'pay', text: 'Checkout', tone: null, x: 210.55 }, { id: 'buy', parent: 'zone', link: null }, { text: 'New note', kind: 'note' }] }] }],
  ['upserts connectors', { diagrams: [{ id: 'map', setConnectors: [{ id: 'pay-to-buy', line: null, to: 'more', toSide: 'left' }, { from: 'buy', to: 'zone', route: 'straight' }] }] }],
  ['replaces the shape and connector lists', { diagrams: [{ id: 'map', shapes: [{ id: 'pay' }, { id: 'api', text: 'Gateway', x: 1, y: 2 }, { text: 'Fresh' }], connectors: [{ from: 'api', to: 'pay' }] }] }],
  ['replaces the shape list and drops the connectors that lose an end', { diagrams: [{ id: 'map', shapes: [{ id: 'api' }, { id: 'pay' }] }] }],
  ['skips a diagram patch the server refuses', { elements: [{ id: 'api', summary: 'Still applied locally.' }], diagrams: [{ id: 'map', setShapes: [{ id: 'pay', parent: 'nowhere' }] }] }],
  ['removes shapes with their connectors and moves grouped shapes out', { diagrams: [{ id: 'map', removeShapes: ['zone', 'buy'], removeConnectors: ['api-to-pay'] }] }],
  ['removes an element some shapes link to', { remove: { elements: ['checkout'] } }],
  ['removes a diagram another one links to', { remove: { diagrams: ['detail'] } }],
  ['creates a document with blocks', { documents: [{ name: 'Release notes', summary: 'What changed.', parent: 'guide', insertBlocks: [{ blocks: [{ id: 'b-1', md: '## New' }, { id: 'b-2', md: 'Text.' }] }] }] }],
  ['replaces text by occurrence', { documents: [{ id: 'guide', replaceText: [{ block: 'b-text', find: 'API', replace: 'gateway', occurrence: 2 }] }] }],
  ['sets, inserts, moves and removes blocks', { documents: [{ id: 'guide', setBlocks: [{ id: 'b-text', md: 'Shorter.' }], insertBlocks: [{ after: 'b-text', blocks: [{ id: 'b-new', md: '- one\n- two' }] }], moveBlocks: [{ id: 'b-flow', after: null }], removeBlocks: ['b-head'] }] }],
  ['renames and moves a page', { documents: [{ id: 'child', name: 'Appendix', parent: null, order: null }] }],
  ['skips a document patch the server refuses', { elements: [{ id: 'api', summary: 'Still applied locally.' }], documents: [{ id: 'guide', setBlocks: [{ id: 'b-text', md: 'Mine.', expect: 'An older text.' }] }] }],
  ['removes a page with children', { remove: { documents: ['guide'] } }],
  ['creates a requirement with a generated id', { requirements: [{ title: 'Audit access', status: 'accepted', about: ['api', 'api'], decisions: ['retries'] }] }],
  ['accepts and relinks a requirement', { requirements: [{ id: 'durable', status: 'accepted', removeAbout: ['db'], addAbout: ['api'], addDecisions: ['retries'] }] }],
  ['removes an element and reassigns its requirement', { remove: { elements: ['api', 'db'] }, requirements: [{ id: 'durable', about: ['order'] }] }],
  ['removes a requirement without recycling its id for a new one', { remove: { requirements: ['durable'] }, requirements: [{ title: 'Durable' }] }],
  ['removes a requirement', { remove: { requirements: ['durable'] } }],
  ['creates a question with a generated id', { decisions: [{ title: 'Which queue?', about: ['api', 'db', 'api'], context: 'Kafka or SQS.' }] }],
  ['creates a decision as decided', { decisions: [{ id: 'english', title: 'English only', status: 'decided', outcome: 'Everywhere.' }] }],
  ['confirms an assumption', { decisions: [{ id: 'retries', status: 'decided', outcome: 'Three times, then alert.' }] }],
  ['reopens a decision', { decisions: [{ id: 'use-sqlite', status: 'open' }] }],
  ['changes what a decision is about', { decisions: [{ id: 'use-sqlite', removeAbout: ['db'], addAbout: ['order', 'checkout'] }] }],
  ['supersedes a decision', { decisions: [{ id: 'english', title: 'English only', status: 'decided' }, { id: 'retries', supersededBy: 'english' }] }],
  ['clears supersededBy by changing the status', { decisions: [{ id: 'use-mysql', status: 'dropped' }] }],
  ['clears supersededBy with null', { decisions: [{ id: 'use-mysql', supersededBy: null }] }],
  ['removes a decision another one is superseded by', { remove: { decisions: ['use-sqlite'] } }],
  ['removes an element decisions are about', { remove: { elements: ['api'] } }],
] as [string, unknown][]).map(([name, cs]) => [name, cs as PlainChangeSet]);

function comparable(doc: { model: Model; layout: Layout }) {
  const model = JSON.parse(JSON.stringify(doc.model, (key, value) => (key === 'digest' ? undefined : value)));
  const layout = Object.fromEntries(Object.entries(doc.layout).filter(([, positions]) => Object.keys(positions).length));
  return { model, layout };
}

describe('optimistic apply matches the server for plain patches', () => {
  for (const [name, cs] of CASES) {
    it(name, () => {
      const store = new Store({ model: SEED, layout: LAYOUT, now: () => NOW });
      const before = store.snapshot();
      try {
        store.apply(cs, 'human');
      } catch (error) {
        if (!name.startsWith('skips')) throw error;
        store.apply({ ...cs, diagrams: undefined, documents: undefined }, 'human');
      }
      const server = store.snapshot();
      expect(comparable(applyLocal({ model: before.model, layout: before.layout }, cs, NOW.getTime()))).toEqual(comparable(server));
    });
  }

  it('applies a sequence of patches the same way', () => {
    const store = new Store({ model: SEED, layout: LAYOUT, now: () => NOW });
    let local = { model: store.snapshot().model, layout: store.snapshot().layout };
    for (const [, cs] of CASES.filter(([name]) => !name.startsWith('removes') && !name.startsWith('skips'))) {
      store.apply(cs, 'human');
      local = applyLocal(local, cs, NOW.getTime());
    }
    expect(comparable(local)).toEqual(comparable(store.snapshot()));
  });
});
