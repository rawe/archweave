import { describe, expect, it } from 'vitest';
import { TERMS, VIEW_LIST, VIEWS } from '../src/shared/labels.ts';
import { VIEW_KEYS } from '../src/shared/model.ts';
import { GUIDE, INSTRUCTIONS } from '../src/server/guide.ts';

describe('view vocabulary', () => {
  it('names every view once, in tab order, with a sentence on what it holds', () => {
    expect(VIEW_LIST.map((v) => v.key)).toEqual([...VIEW_KEYS]);
    expect(new Set(VIEW_LIST.map((v) => v.name)).size).toBe(VIEW_KEYS.length);
    for (const v of VIEW_LIST) expect(v.summary).toMatch(/^[A-Z].*\.$/);
  });

  it('uses the agreed names and keeps the stable keys', () => {
    expect(VIEWS.map.name).toBe('Architecture Map');
    expect(VIEWS['data-structures'].name).toBe('Data Structures');
    expect(VIEWS.documents.name).toBe('Documents');
    expect(TERMS).toMatchObject({ content: 'Architecture Content', model: 'Architecture Model', views: 'Views' });
    expect(VIEW_KEYS).toEqual(['map', 'requirements', 'decisions', 'data-structures', 'flows', 'diagrams', 'documents']);
  });

  it('tells agents the names the human reads and the keys the tools take', () => {
    for (const v of VIEW_LIST) {
      expect(GUIDE).toContain(`${v.name} (\`${v.key}\`)`);
      expect(INSTRUCTIONS).toContain(v.name);
    }
  });
});
