import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Model } from '../../src/shared/model.ts';
import { requirementList, revealRequirement } from '../../src/web/requirements/filter.ts';
import { DecisionInspector } from '../../src/web/decisions/DecisionInspector.tsx';
import { canLinkToElement } from '../../src/web/inspector/ElementScope.tsx';
import { RequirementInspector } from '../../src/web/requirements/RequirementInspector.tsx';
import { RequirementsView } from '../../src/web/requirements/RequirementsView.tsx';
import { buildIndex } from '../../src/web/state/selectors.ts';
import { deleteSelection } from '../../src/web/state/actions.ts';
import { clearSelection, openDecision, openRequirement, useStore } from '../../src/web/state/store.ts';

vi.mock('../../src/web/api.ts', () => ({ ApiError: class extends Error {}, api: {} }));
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));
vi.mock('../../src/web/lib/theme.ts', () => ({ useTheme: () => 'light', toggleTheme: () => undefined }));
// Let server-rendered components see the same state as the navigation actions.
vi.mock('../../src/web/state/store.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/web/state/store.ts')>();
  const read = <T,>(selector: (s: ReturnType<typeof actual.useStore.getState>) => T) => selector(actual.useStore.getState());
  return { ...actual, useStore: Object.assign(read, actual.useStore) };
});

const author = { author: 'agent', createdAt: '2026-01-02T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z' };
const model = Model.parse({
  elements: [
    { id: 'api', name: 'Order service', kind: 'service' },
    { id: 'checkout', name: 'Checkout', kind: 'component', parentId: 'api' },
    { id: 'db', name: 'Database', kind: 'store' },
  ],
  decisions: [{ ...author, id: 'transaction', title: 'Use transactions', status: 'decided' }],
  requirements: [
    { ...author, id: 'restore', title: 'Restore backups', about: ['db', 'api'], status: 'accepted' },
    { ...author, id: 'atomic', title: 'Atomic writes', about: ['checkout'], description: 'No partial updates', decisions: ['transaction'], updatedAt: '2026-01-03T00:00:00Z' },
    { ...author, id: 'offline', title: 'Offline operation' },
  ],
});

it('offers only records that gain a target when linked from an element', () => {
  expect(canLinkToElement([], 'api')).toBe(false);
  expect(canLinkToElement(['db', 'api'], 'api')).toBe(false);
  expect(canLinkToElement(['db'], 'api')).toBe(true);
});

it('counts requirements losing their last target and opens the affected subtree for review', async () => {
  const scoped = Model.parse({ ...model, requirements: [...model.requirements, { ...author, id: 'local', title: 'Local', about: ['api'] }] });
  useStore.setState({ model: scoped, selection: { elementIds: ['api'], relationIds: [] }, toasts: [] });
  await deleteSelection();
  const warning = useStore.getState().toasts[0]!;
  expect(warning.text).toContain('2 requirements');
  warning.action?.();
  expect(useStore.getState()).toMatchObject({ perspective: 'requirements', requirementAbout: 'api', requirementOnly: false });
  expect(useStore.getState().model).toBe(scoped);
});

describe('Requirements list', () => {
  it('orders by most recent edit, includes whole-project requirements and lists multi-target ones once', () => {
    expect(requirementList(model, {}).list.map((r) => r.id)).toEqual(['atomic', 'offline', 'restore']);
    expect(requirementList(model, { statuses: [] }).list).toEqual([]);
  });

  it('counts statuses and both element scopes under the other filters', () => {
    const filtered = requirementList(model, { about: 'api', statuses: ['accepted'] });
    expect(filtered.list.map((r) => r.id)).toEqual(['restore']);
    expect(filtered.counts).toEqual({ proposed: 1, accepted: 1 });
    expect(filtered.scope).toEqual({ only: 1, inside: 1 });
    const direct = requirementList(model, { about: 'api', only: true, query: 'checkout partial' });
    expect(direct.list).toEqual([]);
    expect(direct.scope).toEqual({ only: 0, inside: 1 });
  });

  it('widens just the controls preventing a linked or edited requirement from showing', () => {
    const atomic = model.requirements[1]!;
    const filter = { about: 'api', only: true, query: 'partial', statuses: ['accepted'] as const };
    const widened = revealRequirement(model, atomic, filter);
    expect(widened).toEqual({ ...filter, only: false, statuses: ['proposed', 'accepted'] });
    expect(revealRequirement(model, atomic, widened)).toBe(widened);
    expect(revealRequirement(model, model.requirements[2]!, widened)).toEqual({ ...widened, about: undefined, query: '' });
  });
});

it('reveals a linked requirement in one jump and shows the link in both inspectors', () => {
  useStore.setState({ model, requirementAbout: 'api', requirementOnly: true, requirementStatuses: ['accepted'] });
  const before = useStore.getState().navToken;
  openRequirement('atomic');
  expect(useStore.getState()).toMatchObject({
    perspective: 'requirements', requirementId: 'atomic', requirementAbout: 'api', requirementOnly: false, navToken: before + 1,
  });
  const list = renderToStaticMarkup(createElement(RequirementsView));
  expect(list).toContain('Atomic writes');
  expect(list).not.toContain('Offline operation');
  const inspector = renderToStaticMarkup(createElement(RequirementInspector, { requirement: model.requirements[1]! }));
  expect(inspector).toContain('Use transactions');
  expect(inspector).toContain('Checkout');
  openDecision('transaction');
  const decision = renderToStaticMarkup(createElement(DecisionInspector, { decision: model.decisions[0]!, index: buildIndex(model) }));
  expect(decision).toContain('Atomic writes');
  clearSelection();
  expect(useStore.getState()).toMatchObject({ requirementId: 'atomic', decisionId: undefined });
});
