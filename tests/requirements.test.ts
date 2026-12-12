import { describe, expect, it } from 'vitest';
import { ModelIntegrityError, RevisionConflict, Store } from '../src/server/store.ts';
import { exportModel } from '../src/server/export.ts';
import { requirementsFor, requirementsWithin } from '../src/shared/requirements.ts';
import { applyLocal, isLayoutOnly } from '../src/web/state/apply.ts';

const model = {
  elements: [
    { id: 'api', name: 'API', kind: 'service' },
    { id: 'orders', name: 'Orders', kind: 'component', parentId: 'api' },
    { id: 'db', name: 'DB', kind: 'store' },
  ],
};
const start = '2026-12-10T12:00:00.000Z';
const metadata = { author: 'human', createdAt: start, updatedAt: start };

describe('requirements', () => {
  it.each(['agent', 'human'] as const)('supports the same lifecycle for %s and keeps unchanged edits out of the journal', (actor) => {
    let clock = new Date(start);
    const store = new Store({ model, now: () => clock });
    const create = { requirements: [{ title: 'No lost updates', status: 'accepted', about: ['api', 'api'] }] };
    expect(store.preview(create, actor).created.requirements).toEqual(['no-lost-updates']);
    expect(store.currentRevision).toBe(0);
    store.apply(create, actor);
    const saved = () => store.snapshot().model.requirements[0]!;
    expect(saved()).toMatchObject({ ...metadata, author: actor, status: 'accepted', about: ['api'], decisions: [] });

    clock = new Date('2026-12-11T12:00:00.000Z');
    const edit = { requirements: [{ id: 'no-lost-updates', title: 'No lost updates' }] };
    expect(store.apply(edit, actor).revision).toBe(1);
    expect(saved().updatedAt).toBe(start);
    expect(isLayoutOnly({ ...edit, layout: {} })).toBe(false);
    expect(() => store.apply({ ...edit, layout: {}, expectedRevision: 0 }, actor)).toThrow(RevisionConflict);
    store.apply({ requirements: [{ id: saved().id, status: 'proposed' }] }, actor === 'human' ? 'agent' : 'human');
    expect(saved()).toMatchObject({ author: actor, createdAt: start, updatedAt: clock.toISOString(), status: 'proposed' });
    expect(store.journal().at(-1)?.summary).toBe('Edited No lost updates: status');
    store.undo();
    expect(saved().status).toBe('accepted');
    store.undo();
    expect(store.journal().at(-1)?.removed.requirements).toEqual(['no-lost-updates']);
  });

  it('resolves multiple links in one change set, and cleans up removed decisions and partial scopes', () => {
    const store = new Store({ model });
    store.apply({
      decisions: [{ id: 'sql', title: 'Use SQL' }, { id: 'txn', title: 'Transactions' }],
      requirements: [{ id: 'safe', title: 'Write atomically', about: ['api', 'db'], decisions: ['sql', 'sql'] }],
    }, 'agent');
    store.apply({ requirements: [{ id: 'safe', addDecisions: ['sql', 'txn'], removeAbout: ['api'], addAbout: ['db', 'orders'] }] }, 'human');
    expect(store.snapshot().model.requirements[0]).toMatchObject({ about: ['db', 'orders'], decisions: ['sql', 'txn'] });
    const change = store.apply({ remove: { elements: ['api'], decisions: ['txn'] } }, 'agent');
    expect(change.updated.requirements).toEqual(['safe']);
    expect(store.snapshot().model.requirements[0]).toMatchObject({ about: ['db'], decisions: ['sql'] });
    store.apply({ requirements: [{ id: 'safe', removeDecisions: ['sql'] }] }, 'human');
    expect(store.snapshot().model.requirements[0]?.decisions).toEqual([]);
  });

  it('never promotes a local requirement to project scope by deleting an element', () => {
    const store = new Store({ model });
    store.apply({ requirements: [{ id: 'local', title: 'Only orders', about: ['orders'] }] }, 'agent');
    const before = store.snapshot();
    const remove = { elements: ['api'] };
    expect(() => store.apply({ remove }, 'human')).toThrow(/local.*last target/);
    expect(store.snapshot()).toEqual(before);
    expect(applyLocal(before, { remove })).toBe(before);
    store.apply({ remove, requirements: [{ id: 'local', addAbout: ['db'] }] }, 'human');
    expect(store.snapshot().model.requirements[0]?.about).toEqual(['db']);
    store.undo();
    store.apply({ remove, requirements: [{ id: 'local', about: [] }] }, 'agent');
    expect(store.snapshot().model.requirements[0]?.about).toEqual([]);
    store.undo();
    store.apply({ remove: { ...remove, requirements: ['local'] } }, 'agent');
    expect(store.snapshot().model.requirements).toEqual([]);
  });

  it('keeps new requirements distinct from a removed requirement with the same title', () => {
    const store = new Store();
    store.apply({ requirements: [{ title: 'Offline' }] }, 'human');
    const change = store.apply({ remove: { requirements: ['offline'] }, requirements: [{ title: 'Offline' }] }, 'agent');
    expect(change.created.requirements).toEqual(['offline-2']);
    expect(change.removed.requirements).toEqual(['offline']);
  });

  it('rejects broken references on load and on write without partial changes', () => {
    const store = new Store({ model });
    const bad = { id: 'bad', title: 'Invalid', about: ['unknown'], decisions: ['missing'] };
    expect(() => new Store({ model: { ...model, requirements: [{ ...metadata, ...bad }] } })).toThrow(ModelIntegrityError);
    expect(() => store.apply({ decisions: [{ title: 'New' }], requirements: [bad] }, 'human')).toThrow(/unknown element `unknown`[\s\S]*unknown decision `missing`/);
    expect(() => store.apply({ requirements: [{ status: 'proposed' }] }, 'agent')).toThrow(/new requirement needs/);
    expect(() => store.apply({ requirements: [{ title: 'New', removeAbout: ['unknown'] }] }, 'agent')).toThrow(/not in `about`/);
    expect(store.currentRevision).toBe(0);
    expect(store.snapshot().model.decisions).toEqual([]);
  });

  it('distinguishes what applies to a scope from what is inside it and exports the scoped list', () => {
    const store = new Store({ model });
    store.apply({
      decisions: [{ id: 'd', title: 'Use transactions' }],
      requirements: [
        { id: 'global', title: 'Offline' },
        { id: 'outer', title: 'No duplicates', about: ['api'] },
        { id: 'inner', title: 'Write atomically', about: ['orders', 'db'], decisions: ['d'], description: '**All** writes.' },
      ],
    }, 'agent');
    const snapshot = store.snapshot();
    expect(requirementsWithin(snapshot.model, 'api').map((r) => r.id)).toEqual(['outer', 'inner']);
    expect(requirementsFor(snapshot.model, 'api').map((r) => r.id)).toEqual(['global', 'outer']);
    expect(requirementsFor(snapshot.model, 'orders').map((r) => r.id)).toEqual(['global', 'outer', 'inner']);
    const { content } = exportModel(snapshot.model, snapshot.layout, { format: 'markdown', scopeId: 'orders', perspectives: ['requirements'] });
    expect(content).toContain('## Requirements');
    expect(content).toContain('### Write atomically');
    expect(content).toContain('**All** writes.');
    expect(content).toContain('**Related decisions:** Use transactions');
    expect(content).not.toContain('### Offline');
  });
});
