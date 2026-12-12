/** Documents as the agent reads them: entries for lists, one document in full, and the human's selection in one. */
import { blockMarkdown, documentBody, headingOutline, mentions, missingTargets, occurrences } from '../shared/documents/pages.ts';
import { describeRef } from '../shared/documents/refs.ts';
import type { Document, DocRef, Model, UiState } from '../shared/model.ts';
import { pruned } from './views.ts';

/** A document in a list. */
export function documentEntry(doc: Document): Record<string, unknown> {
  return pruned({ id: doc.id, name: doc.name, summary: doc.summary, parent: doc.parent, order: doc.order, blocks: doc.blocks.length });
}

const exists = (model: Model) => (ref: DocRef) => describeRef(model, ref, (id) => model.documents.find((d) => d.id === id)).exists;

/** One document in full: its blocks with ids, the body as Markdown, who links here, and what it points at that is gone. */
export function documentDetail(model: Model, doc: Document): Record<string, unknown> {
  const lints = missingTargets(doc, exists(model)).map((m) => `block \`${m.blockId}\`: the ${m.via === 'embed' ? 'embed' : m.via === 'source' ? 'source' : 'link'} points at ${m.ref.type} \`${m.ref.id}\`, which does not exist.`);
  return pruned({
    type: 'document',
    id: doc.id,
    name: doc.name,
    summary: doc.summary,
    parent: doc.parent,
    children: model.documents.filter((d) => d.parent === doc.id).map((d) => ({ id: d.id, name: d.name })),
    blocks: doc.blocks.map((b) => pruned({ id: b.id, md: b.embed ? undefined : (b.md ?? ''), embed: b.embed, sources: b.sources })),
    markdown: documentBody(doc),
    linkedFrom: (mentions(model.documents).get(`doc:${doc.id}`) ?? []).map((m) => ({ id: m.docId, name: m.name, blockIds: m.blockIds })),
    lints,
  });
}

const CONTEXT = 80;

/**
 * The Documents view for `get_context`: the open document's outline and, when the human selected something
 * (or has the caret in a block), that block as stored, the selected text as seen and as Markdown, which match
 * it is, and the text around it. The Markdown is what `replaceText.find` takes, with `occurrence`.
 */
export function docContext(model: Model, ui: UiState): Record<string, unknown> {
  if (!ui.docId) return { documents: model.documents.map(documentEntry) };
  const doc = model.documents.find((d) => d.id === ui.docId);
  if (!doc) return { document: { id: ui.docId, missing: true }, documents: model.documents.map(documentEntry) };
  const out: Record<string, unknown> = {
    document: pruned({ id: doc.id, name: doc.name, summary: doc.summary, blocks: doc.blocks.length, outline: headingOutline(doc) }),
  };
  const sel = ui.docSelection;
  if (!sel) return out;
  const block = doc.blocks.find((b) => b.id === sel.blockId);
  if (!block) return { ...out, docSelection: { blockId: sel.blockId, missing: true, hint: 'The block is gone; call get_document.' } };
  const md = blockMarkdown(block);
  const selection: Record<string, unknown> = { blockId: block.id, block: md, text: sel.text, markdown: sel.markdown };
  if (sel.markdown) {
    const found = occurrences(md, sel.markdown);
    const n = sel.occurrence ?? 1;
    const at = found[n - 1];
    selection.occurrence = n;
    selection.matches = found.length;
    if (at === undefined || (sel.block !== undefined && sel.block !== md)) {
      // Not found, or the browser shows other text than the stored one (an unsaved draft, or a change it has not merged).
      selection.hint = 'The stored block no longer holds the selection as reported (an edit is on its way); call get_context again in a moment.';
    } else {
      selection.before = md.slice(Math.max(0, at - CONTEXT), at);
      selection.after = md.slice(at + sel.markdown.length, at + sel.markdown.length + CONTEXT);
      selection.edit = `replaceText: [{ block: "${block.id}", find: <markdown>, replace: <new text>${found.length > 1 ? `, occurrence: ${n}` : ''}, expect: <block> }]`;
    }
  } else selection.caret = true;
  if (block.sources?.length) selection.sources = block.sources;
  return { ...out, docSelection: pruned(selection) };
}

