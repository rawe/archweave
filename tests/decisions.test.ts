import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { exportModel } from '../src/server/export.ts';
import { Persistence } from '../src/server/persistence.ts';
import { ModelIntegrityError, Store } from '../src/server/store.ts';
import { decisionsMarkdown, decisionsOn, elementDecisions } from '../src/shared/decisions.ts';
import { embedMarkdown } from '../src/shared/documents/embedMarkdown.ts';
import { embedViews } from '../src/shared/documents/embeds.ts';
import { mentions } from '../src/shared/documents/pages.ts';
import { describeRef, missingText, parseRef } from '../src/shared/documents/refs.ts';
import { Model } from '../src/shared/model.ts';
import { tempDir } from './helpers.ts';

let clock = new Date('2026-12-08T10:00:00Z');
const now = () => clock;

const SEED = {
  name: 'Shop',
  elements: [
    { id: 'api', kind: 'service', name: 'Order API' },
    { id: 'checkout', kind: 'component', name: 'Checkout', parentId: 'api' },
    { id: 'pricing', kind: 'module', name: 'Pricing', parentId: 'checkout' },
    { id: 'db', kind: 'store', name: 'Orders DB' },
    { id: 'order', kind: 'data', name: 'Order' },
  ],
};

function shop(): Store {
  clock = new Date('2026-12-08T10:00:00Z');
  return new Store({ model: SEED, now });
}

const decision = (store: Store, id: string) => store.snapshot().model.decisions.find((d) => d.id === id);

describe('decisions in the store', () => {
  it('creates a decision with a slug id, open by default, with author and creation time', () => {
    const store = shop();
    const result = store.apply({ decisions: [{ title: 'Use SQLite?', about: ['db'] }] }, 'agent');
    expect(result.created.decisions).toEqual(['use-sqlite']);
    expect(decision(store, 'use-sqlite')).toEqual({ id: 'use-sqlite', title: 'Use SQLite?', status: 'open', about: ['db'], context: '', outcome: '', author: 'agent', createdAt: '2026-12-08T10:00:00.000Z' });
    expect(store.journal().at(-1)?.summary).toBe('Added 1 decision');
  });

  it('needs a title for a new decision', () => {
    const store = shop();
    expect(() => store.apply({ decisions: [{ status: 'open' }] }, 'human')).toThrow(/decisions\[0\]: a new decision needs `title`/);
    store.apply({ decisions: [{ id: 'use-sqlite', title: 'Use SQLite' }] }, 'human');
    expect(() => store.apply({ decisions: [{ id: 'use-sqlit', status: 'decided' }] }, 'human')).toThrow(/there is no decision `use-sqlit`\. To create it, give `title`\. Did you mean `use-sqlite`\?/);
  });

  it('checks that `about` names existing elements, with a did-you-mean hint', () => {
    const store = shop();
    expect(() => store.apply({ decisions: [{ id: 'use-sqlite', title: 'Use SQLite', about: ['chekout'] }] }, 'agent')).toThrow(
      'decision `use-sqlite`: unknown element `chekout` in `about`. Did you mean `checkout`?',
    );
    store.apply({ elements: [{ id: 'cache', kind: 'store', name: 'Cache' }], decisions: [{ title: 'Cache prices', about: ['cache', 'order'] }] }, 'agent');
    expect(decision(store, 'cache-prices')?.about).toEqual(['cache', 'order']);
  });

  it('applies about, then removeAbout, then addAbout, dropping duplicates and keeping order', () => {
    const store = shop();
    store.apply({ decisions: [{ id: 'd', title: 'D', about: ['api', 'db', 'api'] }] }, 'human');
    expect(decision(store, 'd')?.about).toEqual(['api', 'db']);
    store.apply({ decisions: [{ id: 'd', about: ['checkout', 'db'], removeAbout: ['db'], addAbout: ['order', 'checkout', 'pricing'] }] }, 'human');
    expect(decision(store, 'd')?.about).toEqual(['checkout', 'order', 'pricing']);
    expect(() => store.apply({ decisions: [{ id: 'd', removeAbout: ['api'] }] }, 'human')).toThrow(/removeAbout: `api` is not in `about`\. It is about `checkout`, `order`, `pricing`\./);
  });

  it('supersedes: sets the status, refuses a contradicting status, clears on another status or null', () => {
    const store = shop();
    store.apply({ decisions: [{ id: 'old', title: 'Old', status: 'decided' }, { id: 'new', title: 'New', status: 'decided' }] }, 'human');
    store.apply({ decisions: [{ id: 'old', supersededBy: 'new' }] }, 'human');
    expect(decision(store, 'old')).toMatchObject({ status: 'superseded', supersededBy: 'new' });
    expect(() => store.apply({ decisions: [{ id: 'old', supersededBy: 'new', status: 'decided' }] }, 'human')).toThrow(/`supersededBy` makes the status "superseded", but the patch says "decided"/);
    expect(() => store.apply({ decisions: [{ id: 'old', supersededBy: 'nwe' }] }, 'human')).toThrow(/unknown decision `nwe` in `supersededBy`\. Did you mean `new`\?/);
    expect(() => store.apply({ decisions: [{ id: 'old', supersededBy: 'old' }] }, 'human')).toThrow(/cannot supersede itself/);
    store.apply({ decisions: [{ id: 'old', status: 'dropped' }] }, 'human');
    expect(decision(store, 'old')?.supersededBy).toBeUndefined();
    store.apply({ decisions: [{ id: 'old', supersededBy: 'new' }] }, 'human');
    store.apply({ decisions: [{ id: 'old', supersededBy: null }] }, 'human');
    expect(decision(store, 'old')).toMatchObject({ status: 'superseded' });
    expect(decision(store, 'old')?.supersededBy).toBeUndefined();
  });

  it('refuses supersede cycles', () => {
    const store = shop();
    store.apply({ decisions: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B', supersededBy: 'a' }] }, 'human');
    expect(() => store.apply({ decisions: [{ id: 'a', supersededBy: 'b' }] }, 'human')).toThrow(/closes a cycle \(`a` → `b` → `a`\)/);
  });

  it('sets decidedAt when the status becomes decided, keeps it otherwise, drops it for open or assumed', () => {
    const store = shop();
    store.apply({ decisions: [{ id: 'd', title: 'D', status: 'assumed' }] }, 'agent');
    expect(decision(store, 'd')?.decidedAt).toBeUndefined();
    clock = new Date('2026-12-09T08:00:00Z');
    store.apply({ decisions: [{ id: 'd', status: 'decided' }] }, 'human');
    expect(decision(store, 'd')?.decidedAt).toBe('2026-12-09T08:00:00.000Z');
    clock = new Date('2026-12-10T08:00:00Z');
    store.apply({ decisions: [{ id: 'd', outcome: 'Yes.', status: 'decided' }] }, 'human');
    expect(decision(store, 'd')?.decidedAt).toBe('2026-12-09T08:00:00.000Z');
    store.apply({ decisions: [{ id: 'd', status: 'dropped' }] }, 'human');
    expect(decision(store, 'd')?.decidedAt).toBe('2026-12-09T08:00:00.000Z');
    store.apply({ decisions: [{ id: 'd', status: 'open' }] }, 'human');
    expect(decision(store, 'd')?.decidedAt).toBeUndefined();
  });

  it('takes removed elements and their descendants out of `about` with a warning; the decision stays', () => {
    const store = shop();
    store.apply({ decisions: [{ id: 'd', title: 'D', about: ['pricing', 'db'] }] }, 'human');
    const result = store.apply({ remove: { elements: ['api'] } }, 'human');
    expect(decision(store, 'd')?.about).toEqual(['db']);
    expect(result.updated.decisions).toEqual(['d']);
    expect(result.warnings).toEqual(['decision `d`: no longer about `pricing`, removed in this change set.']);
    expect(() => store.apply({ remove: { elements: ['db'] }, decisions: [{ id: 'd', addAbout: ['db'] }] }, 'human')).toThrow(/unknown element `db` in `about`\. It is removed in this change set\./);
  });

  it('moves a decision that lost every element to the nearest remaining parent; top level becomes project-wide', () => {
    const store = shop();
    store.apply({ decisions: [{ id: 'd', title: 'D', about: ['pricing'] }, { id: 'e', title: 'E', about: ['db'] }] }, 'human');
    const result = store.apply({ remove: { elements: ['checkout', 'db'] } }, 'human');
    expect(decision(store, 'd')?.about).toEqual(['api']);
    expect(decision(store, 'e')?.about).toEqual([]);
    expect(result.warnings).toEqual([
      'decision `d`: no longer about `pricing`, removed in this change set; now about `api`, the nearest remaining parent.',
      'decision `e`: no longer about `db`, removed in this change set; now about the whole project.',
    ]);
  });

  it('removing a decision clears supersededBy pointers to it, keeping the status', () => {
    const store = shop();
    store.apply({ decisions: [{ id: 'new', title: 'New' }, { id: 'old', title: 'Old', supersededBy: 'new' }] }, 'human');
    const result = store.apply({ remove: { decisions: ['new'] } }, 'human');
    expect(result.removed.decisions).toEqual(['new']);
    expect(decision(store, 'old')).toMatchObject({ status: 'superseded' });
    expect(decision(store, 'old')?.supersededBy).toBeUndefined();
    expect(() => store.apply({ remove: { decisions: ['nwe'] } }, 'human')).toThrow(/remove.decisions: unknown decision `nwe`/);
  });

  it('journals an edit with a generated summary and coalesces quick edits', () => {
    const store = shop();
    store.apply({ decisions: [{ id: 'd', title: 'Use SQLite' }] }, 'human');
    store.apply({ decisions: [{ id: 'd', status: 'decided' }] }, 'human');
    expect(store.journal().at(-1)?.summary).toBe('Edited Use SQLite: status');
    store.apply({ decisions: [{ id: 'd', outcome: 'One file.' }] }, 'human');
    expect(store.journal()).toHaveLength(2);
    expect(store.journal().at(-1)?.summary).toBe('Edited Use SQLite: status, outcome');
  });

  it('undoes decision changes', () => {
    const store = shop();
    store.apply({ decisions: [{ id: 'd', title: 'D' }] }, 'human');
    store.apply({ decisions: [{ id: 'd', status: 'decided' }], summary: 'Decide' }, 'human');
    store.undo();
    expect(decision(store, 'd')?.status).toBe('open');
    store.undo();
    expect(decision(store, 'd')).toBeUndefined();
    expect(store.journal().at(-1)?.created.decisions).toEqual([]);
    expect(store.journal().at(-1)?.removed.decisions).toEqual(['d']);
  });

  it('checks decisions on load', () => {
    const base = { createdAt: '2026-12-08T10:00:00Z', author: 'human' };
    const load = (decisions: unknown[]) => new Store({ model: { ...SEED, decisions } });
    expect(() => load([{ id: 'd', title: 'D', about: ['gone'], ...base }])).toThrow(ModelIntegrityError);
    expect(() => load([{ id: 'd', title: 'D', supersededBy: 'gone', ...base }])).toThrow(/unknown decision `gone` in `supersededBy`/);
    expect(() => load([{ id: 'd', title: 'D', ...base }, { id: 'd', title: 'E', ...base }])).toThrow(/duplicate decision id `d`/);
    expect(() =>
      load([
        { id: 'a', title: 'A', status: 'decided', supersededBy: 'b', ...base },
        { id: 'b', title: 'B', ...base },
      ]),
    ).toThrow(/decision `a`: `supersededBy` needs the status "superseded", not "decided"/);
    expect(() =>
      load([
        { id: 'a', title: 'A', status: 'superseded', supersededBy: 'b', ...base },
        { id: 'b', title: 'B', status: 'superseded', supersededBy: 'a', ...base },
      ]),
    ).toThrow(/supersede cycle: `a` → `b` → `a`/);
  });
});

describe('decision persistence', () => {
  const open: Persistence[] = [];
  afterEach(async () => {
    await Promise.all(open.splice(0).map((p) => p.close()));
  });

  it('writes decisions sorted into model.json without defaults and reads them back', async () => {
    const dir = tempDir();
    const boot = async () => {
      const persistence = new Persistence(dir, { debounceMs: 10, log: () => undefined });
      open.push(persistence);
      const store = new Store({ ...(await persistence.load()), now });
      persistence.attach(store);
      return { persistence, store };
    };
    const first = await boot();
    first.store.apply({ elements: [{ id: 'db', kind: 'store', name: 'DB' }], decisions: [{ id: 'z', title: 'Z', status: 'decided', about: ['db'] }, { id: 'a', title: 'A' }] }, 'agent');
    await first.persistence.flush();
    const stored = JSON.parse(fs.readFileSync(path.join(dir, 'model.json'), 'utf8'));
    expect(stored.decisions).toEqual([
      { id: 'a', title: 'A', author: 'agent', createdAt: clock.toISOString() },
      { id: 'z', title: 'Z', status: 'decided', about: ['db'], author: 'agent', createdAt: clock.toISOString(), decidedAt: clock.toISOString() },
    ]);
    await first.persistence.close();
    const second = await boot();
    expect(second.store.snapshot().model.decisions).toEqual(first.store.snapshot().model.decisions.toSorted((a, b) => a.id.localeCompare(b.id)));
  });
});

const model = Model.parse({
  ...SEED,
  decisions: [
    { id: 'sqlite', title: 'Store orders in SQLite', status: 'decided', about: ['db', 'checkout'], context: 'Postgres or SQLite.', outcome: 'SQLite: one file.', author: 'human', createdAt: '2026-12-01T09:00:00Z', decidedAt: '2026-12-08T09:00:00Z' },
    { id: 'round', title: 'Round prices up?', status: 'assumed', about: ['pricing'], outcome: 'Half up.', author: 'agent', createdAt: '2026-12-02T09:00:00Z' },
    { id: 'tax', title: 'Who computes tax?', about: ['pricing'], author: 'agent', createdAt: '2026-12-03T09:00:00Z' },
    { id: 'mysql', title: 'Store orders in MySQL', status: 'superseded', supersededBy: 'sqlite', about: ['db'], author: 'human', createdAt: '2026-11-01T09:00:00Z', decidedAt: '2026-11-02T09:00:00Z' },
    { id: 'general', title: 'English only', status: 'decided', author: 'human', createdAt: '2026-11-05T09:00:00Z', decidedAt: '2026-11-05T09:00:00Z' },
  ],
});

describe('decision lookups', () => {
  it('finds the decisions binding an element: its own, inherited from ancestors, and the project-wide ones', () => {
    expect(decisionsOn(model, 'pricing').map(({ decision, on }) => [decision.id, on])).toEqual([
      ['sqlite', 'checkout'],
      ['round', undefined],
      ['tax', undefined],
      ['general', undefined],
    ]);
    expect(decisionsOn(model, 'pricing').find((d) => d.decision.id === 'general')?.projectWide).toBe(true);
  });

  it("lists an element's active decisions inside it, decided, then assumed, then open", () => {
    expect(elementDecisions(model, 'api').map((d) => d.id)).toEqual(['sqlite', 'round', 'tax']);
    expect(elementDecisions(model, 'db').map((d) => d.id)).toEqual(['sqlite']);
  });
});

describe('decisions in documents', () => {
  it('references decisions by title, and says when one is gone', () => {
    expect(parseRef('archweave:decision/sqlite')).toEqual({ type: 'decision', id: 'sqlite' });
    expect(describeRef(model, { type: 'decision', id: 'sqlite' })).toEqual({ exists: true, name: 'Store orders in SQLite', label: 'decision' });
    expect(describeRef(model, { type: 'decision', id: 'gone' })).toEqual({ exists: false, name: 'gone', label: 'decision' });
    expect(missingText({ type: 'decision', id: 'gone' })).toBe('This decision no longer exists');
  });

  it('offers a card for a decision and a decisions list for every element', () => {
    expect(embedViews(model, { type: 'decision', id: 'sqlite' }).map((v) => v.id)).toEqual(['card']);
    expect(embedViews(model, { type: 'element', id: 'order' }).at(-1)?.id).toBe('decisions');
  });

  it('renders the card and the list as Markdown', () => {
    expect(embedMarkdown(model, { type: 'decision', id: 'sqlite' }).markdown).toBe('**Store orders in SQLite**\n\nDecided\n\nSQLite: one file.');
    expect(embedMarkdown(model, { type: 'element', id: 'api' }, 'decisions').markdown).toBe(
      [
        '| Decision | Status | About |',
        '| --- | --- | --- |',
        '| Store orders in SQLite | Decided | Orders DB, Checkout |',
        '| Round prices up? | Assumed | Pricing |',
        '| Who computes tax? | Open | Pricing |',
      ].join('\n'),
    );
    expect(embedMarkdown(model, { type: 'element', id: 'order' }, 'decisions').markdown).toBe('_No decisions yet._');
    expect(embedMarkdown(model, { type: 'decision', id: 'gone' }).markdown).toBe('_This decision no longer exists._');
  });

  it('counts links, embeds and sources to decisions as mentions', () => {
    const docs = Model.parse({
      documents: [
        { id: 'adr', name: 'ADR', blocks: [{ id: 'b-1', md: 'See [SQLite](archweave:decision/sqlite).' }, { id: 'b-2', embed: { item: { type: 'decision', id: 'sqlite' } }, sources: [{ type: 'decision', id: 'tax' }] }] },
      ],
    }).documents;
    expect(mentions(docs).get('decision:sqlite')).toEqual([{ docId: 'adr', name: 'ADR', blockIds: ['b-1', 'b-2'] }]);
    expect(mentions(docs).get('decision:tax')).toEqual([{ docId: 'adr', name: 'ADR', blockIds: ['b-2'] }]);
  });
});

describe('decision log', () => {
  it('writes an ADR-style log', () => {
    const byId = (id: string) => model.decisions.find((d) => d.id === id)!;
    expect(decisionsMarkdown(model, [byId('sqlite'), byId('round'), byId('tax'), byId('mysql')])).toBe(
      [
        '# Decisions',
        '## Store orders in SQLite',
        '**Status:** Decided · 2026-12-08 · **About:** Orders DB, Checkout',
        '### Context',
        'Postgres or SQLite.',
        '### Decision',
        'SQLite: one file.',
        '## Round prices up?',
        '**Status:** Assumed · 2026-12-02 · **About:** Pricing',
        '### Assumption',
        'Half up.',
        '## Who computes tax?',
        '**Status:** Open · 2026-12-03 · **About:** Pricing',
        '## Store orders in MySQL',
        '**Status:** Superseded · 2026-11-02 · **About:** Orders DB',
        'Superseded by: Store orders in SQLite',
      ].join('\n\n') + '\n',
    );
    expect(decisionsMarkdown(model, [], { title: 'Checkout decisions' })).toBe('# Checkout decisions\n\n_No decisions yet._\n');
  });

  it('is a section of the markdown export, limited to the scope', () => {
    const all = exportModel(model, {}, { format: 'markdown' }).content;
    expect(all).toContain('## Decisions\n\n### Store orders in MySQL');
    expect(all).toContain('### English only\n\n**Status:** Decided · 2026-11-05\n');
    const scoped = exportModel(model, {}, { format: 'markdown', scopeId: 'checkout' }).content;
    expect(scoped).toContain('### Round prices up?');
    expect(scoped).not.toContain('English only');
    expect(scoped).not.toContain('MySQL');
    expect(exportModel(model, {}, { format: 'markdown', perspectives: ['structure'] }).content).not.toContain('## Decisions');
    expect(exportModel(model, {}, { format: 'mermaid' }).content).not.toContain('## Decisions');
  });
});
