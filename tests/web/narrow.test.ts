import { describe, expect, it } from 'vitest';
import { isNarrowQuery, matchesNarrowing, matchOptions, narrowingLabel, narrowOptions, type Narrowable } from '../../src/web/lib/narrow.ts';
import { MAP_KINDS } from '../../src/web/lib/kinds.tsx';

const KINDS = [...MAP_KINDS, 'schema' as const];

type Item = Narrowable & { id: string };

const mixed: Item[] = [
  { id: 'web', group: 'Elements', kind: 'app' },
  { id: 'api', group: 'Elements', kind: 'service' },
  { id: 'state', group: 'Elements', kind: 'component' },
  { id: 'order', group: 'Schemas', kind: 'schema' },
  { id: 'calls', group: 'Relations' },
  { id: 'apply', group: 'Flows' },
];

const elementsOnly: Item[] = [
  { id: 'top' },
  { id: 'web', kind: 'app' },
  { id: 'api', kind: 'service' },
  { id: 'state', kind: 'component' },
];

describe('narrowOptions', () => {
  it('offers the groups in the order they appear, then the element kinds among the entries', () => {
    const options = narrowOptions(mixed, MAP_KINDS);
    expect(options.map((o) => o.label)).toEqual(['Elements', 'Schemas', 'Relations', 'Flows', 'Service', 'App', 'Component']);
    expect(options.filter((o) => 'kind' in o.narrowing).every((o) => o.heading === 'Elements by kind')).toBe(true);
  });

  it('offers schemas as their group, not again as a kind, where the search is grouped', () => {
    expect(narrowOptions(mixed, KINDS).some((o) => 'kind' in o.narrowing && o.narrowing.kind === 'schema')).toBe(false);
  });

  it('offers schemas as a kind where the search lists elements and schemas without groups', () => {
    const options = narrowOptions([{ kind: 'service' }, { kind: 'schema' }], KINDS);
    expect(options.map((o) => o.label)).toEqual(['Service', 'Schema']);
  });

  it('offers only kinds where every entry is an element, so nothing else can be reached', () => {
    const options = narrowOptions(elementsOnly, MAP_KINDS);
    expect(options.every((o) => 'kind' in o.narrowing)).toBe(true);
    expect(options[0]!.heading).toBe('Narrow to');
  });

  it('offers nothing when there is only one group and one kind', () => {
    expect(narrowOptions([{ group: 'Schemas', kind: 'schema' }, { group: 'Schemas', kind: 'schema' }], MAP_KINDS)).toEqual([]);
    expect(narrowOptions([{ kind: 'app' }, { kind: 'app' }], MAP_KINDS)).toEqual([]);
    expect(narrowOptions([], MAP_KINDS)).toEqual([]);
  });
});

describe('matchesNarrowing', () => {
  it('only ever hides entries: every narrowing keeps a subset of what the search offered', () => {
    for (const items of [mixed, elementsOnly])
      for (const option of narrowOptions(items, MAP_KINDS)) {
        const kept = items.filter((i) => matchesNarrowing(i, option.narrowing));
        expect(kept.length).toBeGreaterThan(0);
        expect(kept.every((i) => items.includes(i))).toBe(true);
      }
  });

  it('keeps exactly the entries of the chosen group or kind', () => {
    expect(mixed.filter((i) => matchesNarrowing(i, { group: 'Relations' })).map((i) => i.id)).toEqual(['calls']);
    expect(mixed.filter((i) => matchesNarrowing(i, { kind: 'component' })).map((i) => i.id)).toEqual(['state']);
    expect(elementsOnly.filter((i) => matchesNarrowing(i, { kind: 'app' })).map((i) => i.id)).toEqual(['web']);
    expect(mixed.filter((i) => matchesNarrowing(i, null))).toEqual(mixed);
  });
});

describe('matchOptions', () => {
  const options = narrowOptions(mixed, MAP_KINDS);

  it('lists every option, in order, for a bare colon', () => {
    expect(matchOptions(options, ':')).toEqual(options);
  });

  it('finds a kind directly, without choosing Elements first', () => {
    expect(matchOptions(options, ':comp').map((o) => o.label)).toEqual(['Component']);
  });

  it('keeps the options under their headings', () => {
    const headings = matchOptions(options, ':e').map((o) => o.heading);
    expect(new Set(headings).size).toBe(2);
    expect(headings).toEqual([...headings.filter((h) => h === 'Narrow to'), ...headings.filter((h) => h === 'Elements by kind')]);
  });
});

describe('narrow query and label', () => {
  it('reads a leading colon only', () => {
    expect(isNarrowQuery(':comp')).toBe(true);
    expect(isNarrowQuery('Web: UI')).toBe(false);
    expect(narrowingLabel({ kind: 'external' })).toBe('External system');
    expect(narrowingLabel({ group: 'Flows' })).toBe('Flows');
  });
});
