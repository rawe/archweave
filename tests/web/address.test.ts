import { describe, expect, it } from 'vitest';
import { hashOf, parseHash } from '../../src/web/state/bootstrap.ts';
import { Model } from '../../src/shared/model.ts';
import { getState, type State } from '../../src/web/state/store.ts';

const model = Model.parse({ name: 'Shop', elements: [{ id: 'order', kind: 'data', name: 'Order' }] });
const at = (hash: string) => ({ ...getState(), model, ...parseHash(hash) }) as State;

describe('browser addresses', () => {
  it('opens the view a saved address names, by its stable key', () => {
    expect(parseHash('#/structure')).toMatchObject({ view: 'structure', scopeId: undefined });
    expect(parseHash('#/structure/api')).toMatchObject({ view: 'structure', scopeId: 'api' });
    expect(parseHash('#/data/order')).toMatchObject({ view: 'data', selection: { elementIds: ['order'], relationIds: [] } });
    expect(parseHash('#/docs/guides%2Fsetup.md')).toMatchObject({ view: 'docs', docId: 'guides/setup.md' });
    expect(parseHash('#/flows/checkout')).toMatchObject({ view: 'flows', flowId: 'checkout' });
    expect(parseHash('#/diagrams/overview')).toMatchObject({ view: 'diagrams', diagramId: 'overview' });
    expect(parseHash('#/requirements')).toMatchObject({ view: 'requirements' });
    expect(parseHash('#/decisions')).toMatchObject({ view: 'decisions' });
  });

  it('writes the same addresses it reads, so links keep working both ways', () => {
    for (const hash of ['#/structure', '#/structure/api', '#/data', '#/data/order', '#/docs', '#/docs/guides%2Fsetup.md', '#/flows/checkout', '#/diagrams/overview', '#/requirements']) {
      expect(hashOf(at(hash))).toBe(hash);
    }
  });

  it('does not take a view name for a key', () => {
    expect(parseHash('#/architecture-map')).toBeNull();
    expect(parseHash('#/documents')).toBeNull();
  });
});
