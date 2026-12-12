import { describe, expect, it } from 'vitest';
import { DocEmbed, type DocList, Document, Model } from '../src/shared/model.ts';
import { listRows } from '../src/shared/documents/lists.ts';
import { pageMarkdown } from '../src/shared/documents/pageExport.ts';
import { blocksFromMarkdown, documentBody, documentMentions, embedLine, parseEmbedLine } from '../src/shared/documents/pages.ts';
import { canonicalDocument } from '../src/server/canonical.ts';
import { documentDetail } from '../src/server/docViews.ts';

const record = { author: 'agent', createdAt: '2026-01-01', updatedAt: '2026-01-01' };
const model = Model.parse({
  elements: [
    { id: 'api', name: 'API', kind: 'service' },
    { id: 'cart', name: 'Cart', kind: 'component', parentId: 'api' },
  ],
  requirements: [
    { ...record, id: 'one', title: 'Works offline', description: 'Even during **outages**.', about: ['cart'], status: 'accepted' },
    { ...record, id: 'two', title: 'Sync after reconnect' },
  ],
  decisions: [
    { ...record, id: 'how', title: 'Store cart locally?', about: ['cart'] },
    { ...record, id: 'where', title: 'Use JSON', about: ['api'], status: 'decided' },
  ],
});

describe('document lists', () => {
  it('round-trips both modes and single cards through Markdown, preserving block ids', () => {
    const doc = Document.parse({
      id: 'page', name: 'Scope',
      blocks: [
        { id: 'a', embed: { item: { type: 'requirements', filter: { about: 'api', query: 'ä&b (x+y)?', statuses: ['accepted'] } } } },
        { id: 'b', embed: { item: { type: 'decisions', ids: ['where', 'how'] }, caption: 'Our [choices]' } },
        { id: 'c', embed: { item: { type: 'requirement', id: 'one' } } },
        { id: 'd', embed: { item: { type: 'decisions', filter: {} } } },
      ],
    });
    const saved = JSON.stringify(canonicalDocument(doc));
    expect(Document.parse({ id: doc.id, ...JSON.parse(saved) })).toEqual(doc);
    expect(blocksFromMarkdown(documentBody(doc), doc.blocks)).toEqual(doc.blocks);
    expect(documentMentions(doc).map((m) => m.ref.id)).toEqual(['api', 'where', 'how', 'one']);
    const { markdown } = pageMarkdown(model, doc);
    expect(markdown).toContain('No matching requirements');
    expect(markdown).toContain('Even during **outages**.');
    expect(markdown).toContain('| Use JSON | Decided | API |');
    expect(markdown).toContain('| Store cart locally? | Open | Cart |');
  });

  it('preserves selected order on rename and reports deleted entries and missing scopes', () => {
    const list: DocList = { type: 'requirements', ids: ['two', 'old', 'one'] };
    const renamed = Model.parse({ ...model, requirements: [{ ...model.requirements[0], title: 'New name' }, model.requirements[1]] });
    expect(listRows(renamed, list).map((r) => [r.title, r.status])).toEqual([['Sync after reconnect', 'Proposed'], ['old', 'Missing'], ['New name', 'Accepted']]);
    const doc = Document.parse({ id: 'page', name: 'Test', blocks: [
      { id: 'a', embed: { item: list } },
      { id: 'b', embed: { item: { type: 'decisions', filter: { about: 'gone' } } } },
    ] });
    expect(documentDetail(renamed, doc).lints).toEqual([expect.stringMatching(/requirement `old`/), expect.stringMatching(/element `gone`/)]);
  });

  it('recomputes descendant, text and status filters for both collections', () => {
    const req: DocList = { type: 'requirements', filter: { about: 'api', query: 'cart outage', statuses: ['accepted'] } };
    expect(listRows(model, req).map((r) => r.id)).toEqual(['one']);
    expect(listRows(model, { ...req, filter: { ...req.filter, only: true } })).toEqual([]);
    const decisions: DocList = { type: 'decisions', filter: { about: 'api', statuses: ['open'] } };
    expect(listRows(model, decisions).map((r) => r.id)).toEqual(['how']);
    expect(listRows(Model.parse({ ...model, decisions: [...model.decisions, { ...record, id: 'when', title: 'When?', about: ['api'] }] }), decisions)).toHaveLength(2);
  });

  it('rejects invalid filters instead of broadening the result', () => {
    for (const item of [
      { type: 'requirements', filter: {}, ids: ['one'] },
      { type: 'decisions', filter: { statuses: ['accepted'] } },
      { type: 'requirements', ids: ['one', 'one'] },
      { type: 'decisions', ids: [] },
    ]) expect(DocEmbed.safeParse({ item }).success).toBe(false);
    expect(parseEmbedLine('![](archweave:requirements?about=api&ids=one)')).toBeUndefined();
    expect(parseEmbedLine('![](archweave:decisions?only=maybe)')).toBeUndefined();
    expect(embedLine({ item: { type: 'decisions', filter: { statuses: ['open', 'assumed'] } } })).toBe('![](archweave:decisions?statuses=open,assumed)');
  });
});
