import { describe, expect, it } from 'vitest';
import { hashOf, parseHash } from '../../src/web/state/bootstrap.ts';
import { Model } from '../../src/shared/model.ts';
import { getState, type State } from '../../src/web/state/store.ts';

const model = Model.parse({ name: 'Shop', elements: [{ id: 'order', kind: 'data', name: 'Order' }] });
const at = (hash: string) => ({ ...getState(), model, ...parseHash(hash) }) as State;

describe('browser addresses', () => {
  it('opens the view an address names by its key', () => {
    expect(parseHash('#/map')).toMatchObject({ view: 'map', scopeId: undefined });
    expect(parseHash('#/map/api')).toMatchObject({ view: 'map', scopeId: 'api' });
    expect(parseHash('#/data-structures/order')).toMatchObject({ view: 'data-structures', selection: { elementIds: ['order'], relationIds: [] } });
    expect(parseHash('#/documents/guides%2Fsetup.md')).toMatchObject({ view: 'documents', docId: 'guides/setup.md' });
    expect(parseHash('#/flows/checkout')).toMatchObject({ view: 'flows', flowId: 'checkout' });
    expect(parseHash('#/diagrams/overview')).toMatchObject({ view: 'diagrams', diagramId: 'overview' });
    expect(parseHash('#/requirements')).toMatchObject({ view: 'requirements' });
    expect(parseHash('#/decisions')).toMatchObject({ view: 'decisions' });
  });

  it('writes the same addresses it reads, so links keep working both ways', () => {
    for (const hash of ['#/map', '#/map/api', '#/data-structures', '#/data-structures/order', '#/documents', '#/documents/guides%2Fsetup.md', '#/flows/checkout', '#/diagrams/overview', '#/requirements']) {
      expect(hashOf(at(hash))).toBe(hash);
    }
  });

  it('still opens addresses saved before the views were renamed, and writes the new one', () => {
    const legacy: [string, string][] = [
      ['#/structure', '#/map'],
      ['#/structure/api', '#/map/api'],
      ['#/data', '#/data-structures'],
      ['#/data/order', '#/data-structures/order'],
      ['#/docs', '#/documents'],
      ['#/docs/guides%2Fsetup.md', '#/documents/guides%2Fsetup.md'],
    ];
    for (const [old, now] of legacy) {
      expect(parseHash(old)).toEqual(parseHash(now));
      expect(hashOf(at(old))).toBe(now);
    }
  });

  it('does not take a view name for a key', () => {
    expect(parseHash('#/architecture-map')).toBeNull();
    expect(parseHash('#/data-structure')).toBeNull();
    expect(parseHash('#/constructor')).toBeNull();
  });
});
