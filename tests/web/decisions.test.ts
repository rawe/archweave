import { describe, expect, it } from 'vitest';
import { Model } from '../../src/shared/model.ts';
import { decisionsHash, parseDecisionsAddress } from '../../src/web/decisions/address.ts';
import {
  attentionCount,
  decisionMarks,
  DEFAULT_STATUS_CHIPS,
  filterDecisions,
  groupDecisions,
  inListOrder,
  isAttentionOnly,
  marksTip,
  revealIn,
  toggleAttention,
  toggleChip,
  type DecisionFilter,
} from '../../src/web/decisions/filter.ts';

const model = Model.parse({
  elements: [
    { id: 'api', kind: 'service', name: 'Order API' },
    { id: 'checkout', kind: 'component', name: 'Checkout', parentId: 'api' },
    { id: 'pricing', kind: 'module', name: 'Pricing', parentId: 'checkout' },
    { id: 'db', kind: 'store', name: 'Orders DB' },
  ],
  decisions: [
    { id: 'pg', title: 'Use Postgres', status: 'decided', about: ['db'], outcome: 'For transactions.', author: 'human', createdAt: '2026-12-01T10:00:00Z', decidedAt: '2026-12-03T10:00:00Z' },
    { id: 'retry', title: 'Retry failed payments?', status: 'open', about: ['checkout'], author: 'agent', createdAt: '2026-12-02T10:00:00Z' },
    { id: 'round', title: 'Round prices per line', status: 'assumed', about: ['pricing', 'checkout'], author: 'agent', createdAt: '2026-12-04T10:00:00Z' },
    { id: 'rest', title: 'REST over gRPC', status: 'decided', about: ['api'], author: 'human', createdAt: '2026-11-01T10:00:00Z', decidedAt: '2026-11-02T10:00:00Z' },
    { id: 'old', title: 'Use MySQL', status: 'superseded', supersededBy: 'pg', about: ['db'], author: 'human', createdAt: '2026-10-01T10:00:00Z' },
    { id: 'gone', title: 'Cache prices', status: 'dropped', about: ['pricing'], author: 'agent', createdAt: '2026-10-02T10:00:00Z' },
    { id: 'license', title: 'Which license?', status: 'open', author: 'human', createdAt: '2026-12-05T10:00:00Z' },
  ],
});

const ids = (list: { id: string }[]) => list.map((d) => d.id);
const decision = (id: string) => model.decisions.find((d) => d.id === id)!;
const all: DecisionFilter = { statuses: ['open', 'assumed', 'decided', 'history'], query: '' };
const standard: DecisionFilter = { statuses: DEFAULT_STATUS_CHIPS, query: '' };

describe('the decisions list', () => {
  it('shows what still applies by default and counts every status chip', () => {
    const { list, counts, scope } = filterDecisions(model, standard);
    expect(ids(list).sort()).toEqual(['license', 'pg', 'rest', 'retry', 'round']);
    expect(counts).toEqual({ open: 2, assumed: 1, decided: 2, history: 2 });
    expect(scope).toBeUndefined();
  });

  it('lists exactly the statuses whose chips are on, the history as one', () => {
    expect(ids(filterDecisions(model, { ...all, statuses: ['open'] }).list).sort()).toEqual(['license', 'retry']);
    expect(ids(filterDecisions(model, { ...all, statuses: ['history'] }).list).sort()).toEqual(['gone', 'old']);
    expect(filterDecisions(model, { ...all, statuses: [] }).list).toEqual([]);
  });

  it('narrows to an element and everything inside it, and counts within that', () => {
    const { list, counts, scope } = filterDecisions(model, { ...all, about: 'checkout' });
    expect(ids(list).sort()).toEqual(['gone', 'retry', 'round']);
    expect(counts).toEqual({ open: 1, assumed: 1, decided: 0, history: 1 });
    expect(scope).toEqual({ only: 2, inside: 3 });
  });

  it('narrows to the element itself in only-mode, and counts both modes with the status and text filters', () => {
    const only = filterDecisions(model, { ...standard, about: 'api', only: true });
    expect(ids(only.list)).toEqual(['rest']);
    expect(only.counts).toEqual({ open: 0, assumed: 0, decided: 1, history: 0 });
    expect(only.scope).toEqual({ only: 1, inside: 3 });
    expect(filterDecisions(model, { ...standard, about: 'api', query: 'round' }).scope).toEqual({ only: 0, inside: 1 });
    expect(filterDecisions(model, { ...all, about: 'api' }).scope).toEqual({ only: 1, inside: 4 });
  });

  it('matches every word of the text filter in title, context, outcome or the names it is about', () => {
    expect(ids(filterDecisions(model, { ...all, query: 'transactions' }).list)).toEqual(['pg']);
    expect(ids(filterDecisions(model, { ...all, query: 'orders db mysql' }).list)).toEqual(['old']);
    expect(filterDecisions(model, { ...all, query: 'postgres nothing' }).list).toEqual([]);
  });

  it('groups by the words of the chips, newest first', () => {
    const groups = groupDecisions(filterDecisions(model, all).list);
    expect(ids(groups.open)).toEqual(['license', 'retry']);
    expect(ids(groups.assumed)).toEqual(['round']);
    expect(ids(groups.decided)).toEqual(['pg', 'rest']);
    expect(ids(groups.history)).toEqual(['gone', 'old']);
    expect(ids(inListOrder(groups))).toEqual(['license', 'retry', 'round', 'pg', 'rest', 'gone', 'old']);
  });

  it('counts what needs attention, open and assumed, under the element and text filters', () => {
    expect(attentionCount(filterDecisions(model, standard).counts)).toBe(3);
    expect(attentionCount(filterDecisions(model, { ...standard, statuses: ['history'] }).counts)).toBe(3);
    expect(attentionCount(filterDecisions(model, { ...standard, about: 'pricing' }).counts)).toBe(1);
    expect(attentionCount(filterDecisions(model, { ...standard, query: 'postgres' }).counts)).toBe(0);
  });

  it('shows only what needs attention from the group label, and the default again on a second click', () => {
    expect(toggleAttention(DEFAULT_STATUS_CHIPS)).toEqual(['open', 'assumed']);
    expect(toggleAttention(['open'])).toEqual(['open', 'assumed']);
    expect(toggleAttention(['decided', 'history'])).toEqual(['open', 'assumed']);
    expect(toggleAttention(['open', 'assumed', 'history'])).toEqual(['open', 'assumed']);
    expect(toggleAttention(['assumed', 'open'])).toEqual(['open', 'assumed', 'decided']);
    expect(isAttentionOnly(['assumed', 'open'])).toBe(true);
    expect(isAttentionOnly(['open'])).toBe(false);
    expect(isAttentionOnly(DEFAULT_STATUS_CHIPS)).toBe(false);
  });

  it('toggles one chip and keeps the bar order', () => {
    expect(toggleChip(['open', 'assumed'], 'assumed')).toEqual(['open']);
    expect(toggleChip(['decided'], 'open')).toEqual(['open', 'decided']);
    expect(toggleChip(['open', 'decided'], 'history')).toEqual(['open', 'decided', 'history']);
  });

  it('widens the filters just enough to list a decision opened from elsewhere', () => {
    const filter: DecisionFilter = { statuses: ['decided'], about: 'db', query: '' };
    expect(revealIn(filter, decision('pg'), model)).toBe(filter);
    expect(revealIn(filter, decision('retry'), model)).toEqual({ statuses: ['open', 'decided'], about: undefined, only: false, query: '' });
    expect(revealIn({ ...standard, query: 'postgres' }, decision('gone'), model)).toEqual({ statuses: ['open', 'assumed', 'decided', 'history'], query: '' });
  });

  it('widens only-mode to what is inside before it drops the element filter', () => {
    const only: DecisionFilter = { ...standard, about: 'checkout', only: true };
    expect(revealIn(only, decision('round'), model)).toBe(only);
    expect(revealIn(only, decision('gone'), model)).toEqual({ ...only, statuses: ['open', 'assumed', 'decided', 'history'], only: false });
    expect(revealIn({ ...standard, about: 'pricing', only: true }, decision('retry'), model)).toEqual({ ...standard, about: undefined, only: false });
  });
});

describe('decision marks on the structure canvas', () => {
  const marks = decisionMarks(model);

  it('counts what applies about an element and inside it, each decision once', () => {
    const count = (id: string) => {
      const m = marks.get(id);
      return m && { attention: ids(m.attention), decided: ids(m.decided) };
    };
    expect(count('api')).toEqual({ attention: ['retry', 'round'], decided: ['rest'] });
    expect(count('checkout')).toEqual({ attention: ['retry', 'round'], decided: [] });
    expect(count('pricing')).toEqual({ attention: ['round'], decided: [] });
    expect(count('db')).toEqual({ attention: [], decided: ['pg'] });
  });

  it('leaves out elements with nothing that still applies', () => {
    const onlyHistory = Model.parse({ ...model, decisions: model.decisions.filter((d) => d.id === 'gone' || d.id === 'old') });
    expect(decisionMarks(onlyHistory).size).toBe(0);
  });

  it('names the counts in the words of the perspective and at most five titles with their status, open first', () => {
    expect(marksTip(marks.get('api')!).split('\n')).toEqual([
      '2 need attention (open or assumed) · 1 decided — including inside',
      'Open: Retry failed payments?',
      'Assumed: Round prices per line',
      'Decided: REST over gRPC',
    ]);
    expect(marksTip(marks.get('pricing')!)).toBe('1 needs attention (open or assumed) — including inside\nAssumed: Round prices per line');
    const [round, retry] = [decision('round'), decision('retry')];
    const decided = Array.from({ length: 5 }, (_, i) => ({ ...decision('pg'), title: `D${i}` }));
    expect(marksTip({ attention: [round, retry], decided }).split('\n')).toEqual([
      '2 need attention (open or assumed) · 5 decided — including inside',
      'Open: Retry failed payments?',
      'Assumed: Round prices per line',
      'Decided: D0',
      'Decided: D1',
      'Decided: D2',
      'and 2 more',
    ]);
    expect(marksTip({ attention: [], decided: [decision('pg')] })).toBe('1 decided — including inside\nDecided: Use Postgres');
  });
});

describe('the Decisions address', () => {
  it('holds the selected decision, the element filter and whether it leaves out what is inside', () => {
    expect(decisionsHash({})).toBe('#/decisions');
    expect(decisionsHash({ decisionId: 'pg' })).toBe('#/decisions/pg');
    expect(decisionsHash({ decisionAbout: 'checkout' })).toBe('#/decisions?about=checkout');
    expect(decisionsHash({ decisionAbout: 'checkout', decisionOnly: false })).toBe('#/decisions?about=checkout');
    expect(decisionsHash({ decisionId: 'pg', decisionAbout: 'checkout' })).toBe('#/decisions/pg?about=checkout');
    expect(decisionsHash({ decisionId: 'pg', decisionAbout: 'checkout', decisionOnly: true })).toBe('#/decisions/pg?about=checkout&only=1');
    expect(decisionsHash({ decisionOnly: true })).toBe('#/decisions');
  });

  it('reads back what it writes', () => {
    const views = [{}, { decisionId: 'pg' }, { decisionAbout: 'checkout' }, { decisionId: 'a-b', decisionAbout: 'x-y', decisionOnly: true }];
    for (const view of views) {
      const [path, query = ''] = decisionsHash(view).slice(2).split('?');
      expect(parseDecisionsAddress(path!.split('/')[1], query)).toEqual({ decisionId: undefined, decisionAbout: undefined, decisionOnly: false, ...view });
    }
  });

  it('ignores only-mode without an element', () => {
    expect(parseDecisionsAddress(undefined, 'only=1').decisionOnly).toBe(false);
  });
});
