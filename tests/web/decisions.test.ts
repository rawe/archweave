import { describe, expect, it } from 'vitest';
import { Model } from '../../src/shared/model.ts';
import { decisionsHash, parseDecisionsAddress } from '../../src/web/decisions/address.ts';
import { decisionMarks, filterDecisions, groupDecisions, inListOrder, marksTip, revealIn, type DecisionFilter } from '../../src/web/decisions/filter.ts';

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
const all: DecisionFilter = { status: 'all', query: '' };

describe('the decisions list', () => {
  it('shows the active ones by default and counts every status filter', () => {
    const { list, counts } = filterDecisions(model, { status: 'active', query: '' });
    expect(ids(list).sort()).toEqual(['license', 'pg', 'rest', 'retry', 'round']);
    expect(counts).toEqual({ active: 5, attention: 3, decided: 2, all: 7 });
  });

  it('narrows to an element and everything inside it, and counts within that', () => {
    const { list, counts } = filterDecisions(model, { ...all, about: 'checkout' });
    expect(ids(list).sort()).toEqual(['gone', 'retry', 'round']);
    expect(counts).toEqual({ active: 2, attention: 2, decided: 0, all: 3 });
  });

  it('matches every word of the text filter in title, context, outcome or the names it is about', () => {
    expect(ids(filterDecisions(model, { ...all, query: 'transactions' }).list)).toEqual(['pg']);
    expect(ids(filterDecisions(model, { ...all, query: 'orders db mysql' }).list)).toEqual(['old']);
    expect(filterDecisions(model, { ...all, query: 'postgres nothing' }).list).toEqual([]);
  });

  it('groups what needs attention, what is decided and the history, newest first', () => {
    const groups = groupDecisions(filterDecisions(model, all).list);
    expect(ids(groups.attention)).toEqual(['license', 'round', 'retry']);
    expect(ids(groups.decided)).toEqual(['pg', 'rest']);
    expect(ids(groups.history)).toEqual(['gone', 'old']);
    expect(ids(inListOrder(groups))).toEqual(['license', 'round', 'retry', 'pg', 'rest', 'gone', 'old']);
  });

  it('widens the filters just enough to list a decision opened from elsewhere', () => {
    const filter: DecisionFilter = { status: 'decided', about: 'db', query: '' };
    expect(revealIn(filter, model.decisions.find((d) => d.id === 'pg')!, model)).toBe(filter);
    expect(revealIn(filter, model.decisions.find((d) => d.id === 'retry')!, model)).toEqual({ status: 'active', about: undefined, query: '' });
    expect(revealIn({ status: 'active', query: 'postgres' }, model.decisions.find((d) => d.id === 'gone')!, model)).toEqual({ status: 'all', query: '' });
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

  it('names the counts and at most five titles in the tooltip', () => {
    expect(marksTip(marks.get('api')!)).toBe('2 need attention, 1 decided\n• Retry failed payments?\n• Round prices per line\n• REST over gRPC');
    const many = { attention: [], decided: Array.from({ length: 7 }, (_, i) => ({ ...model.decisions[0]!, title: `D${i}` })) };
    expect(marksTip(many).split('\n')).toEqual(['7 decided', '• D0', '• D1', '• D2', '• D3', '• D4', 'and 2 more']);
  });
});

describe('the Decisions address', () => {
  it('holds the selected decision and the element filter', () => {
    expect(decisionsHash({})).toBe('#/decisions');
    expect(decisionsHash({ decisionId: 'pg' })).toBe('#/decisions/pg');
    expect(decisionsHash({ decisionAbout: 'checkout' })).toBe('#/decisions?about=checkout');
    expect(decisionsHash({ decisionId: 'pg', decisionAbout: 'checkout' })).toBe('#/decisions/pg?about=checkout');
  });

  it('reads back what it writes', () => {
    for (const view of [{}, { decisionId: 'pg' }, { decisionAbout: 'checkout' }, { decisionId: 'a-b', decisionAbout: 'x-y' }]) {
      const [path, query = ''] = decisionsHash(view).slice(2).split('?');
      expect(parseDecisionsAddress(path!.split('/')[1], query)).toEqual({ decisionId: undefined, decisionAbout: undefined, ...view });
    }
  });
});
