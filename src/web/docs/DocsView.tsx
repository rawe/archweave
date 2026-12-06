/**
 * The Docs perspective, for now an embed gallery: a document-width column of embedded items, each switchable
 * between its views, and the exports run on it. It is the working example of every document helper (references,
 * embeds, the target picker, exports) for the document concepts that will replace it.
 */
import { useEffect, useRef, useState } from 'react';
import { Clipboard, FileCode2, FileDown, Plus, Printer, X } from 'lucide-react';
import { embedMarkdown } from '../../shared/docs/embedMarkdown.ts';
import { embedViews } from '../../shared/docs/embeds.ts';
import { describeRef, formatRef, type ItemRef, parseRef } from '../../shared/docs/refs.ts';
import type { Model } from '../../shared/model.ts';
import { cx } from '../lib/dom.ts';
import { getState, toast, useStore } from '../state/store.ts';
import { Embed } from './embeds/EmbedFrame.tsx';
import { copyRichText, downloadHtml, downloadMarkdown, printHtml, renderStaticHtml } from './exportHtml.ts';
import { TargetPicker } from './TargetPicker.tsx';

interface Entry {
  item: ItemRef;
  view?: string;
}

const TITLE = 'Embed gallery';
const KEY = 'archweave.docs.gallery';
const EMBEDDABLE: ItemRef['type'][] = ['element', 'relation', 'flow', 'diagram'];

/** The gallery is a scratch page, remembered per browser. */
function load(): Entry[] {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? '[]') as { ref: string; view?: string }[];
    return stored.flatMap((e) => {
      const item = parseRef(e.ref);
      return item ? [{ item, view: e.view }] : [];
    });
  } catch {
    return [];
  }
}

function save(entries: Entry[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(entries.map((e) => ({ ref: formatRef(e.item), view: e.view }))));
  } catch {
    /* storage unavailable */
  }
}

/** The document as the exports see it: the title and the embeds, without the gallery's controls. */
function GalleryDocument({ entries }: { entries: Entry[] }) {
  return (
    <>
      <h1 className="doc-title">{TITLE}</h1>
      {entries.map((e, i) => (
        <Embed key={`${i}-${formatRef(e.item)}`} item={e.item} view={e.view} />
      ))}
    </>
  );
}

function galleryMarkdown(model: Model, entries: Entry[]) {
  const parts = [`# ${TITLE}`];
  const assets: Record<string, string> = {};
  for (const e of entries) {
    const md = embedMarkdown(model, e.item, e.view);
    parts.push(`## ${describeRef(model, e.item).name}`, md.markdown);
    Object.assign(assets, md.assets);
  }
  return { markdown: `${parts.join('\n\n')}\n`, assets };
}

export function DocsView() {
  const model = useStore((s) => s.model);
  const [entries, setEntries] = useState<Entry[]>(load);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const addRef = useRef<HTMLButtonElement>(null);
  useEffect(() => save(entries), [entries]);

  const run = (what: string, job: () => Promise<unknown>) => {
    setBusy(true);
    job()
      .catch((err: unknown) => toast({ tone: 'error', text: `${what} failed`, detail: err instanceof Error ? err.message : undefined }))
      .finally(() => setBusy(false));
  };
  const doc = <GalleryDocument entries={entries} />;

  return (
    <div className="docs-view">
      <article className="doc-page">
        <header className="doc-head">
          <h1 className="doc-title">{TITLE}</h1>
          <div className="doc-tools">
            <button type="button" className="btn btn-small" disabled={busy || !entries.length} onClick={() => run('Copy', () => copyRichText(doc).then(() => toast({ tone: 'info', text: 'Copied, ready to paste' })))}>
              <Clipboard size={14} strokeWidth={1.7} aria-hidden />
              Copy
            </button>
            <button type="button" className="btn btn-small" disabled={busy || !entries.length} onClick={() => run('Export', async () => downloadHtml(TITLE, await renderStaticHtml(doc, { title: TITLE })))}>
              <FileCode2 size={14} strokeWidth={1.7} aria-hidden />
              Export HTML
            </button>
            <button type="button" className="btn btn-small" disabled={busy || !entries.length} onClick={() => run('Print', async () => printHtml(await renderStaticHtml(doc, { title: TITLE })))}>
              <Printer size={14} strokeWidth={1.7} aria-hidden />
              Print / PDF
            </button>
            <button
              type="button"
              className="btn btn-small"
              disabled={busy || !entries.length}
              onClick={() => {
                const { markdown, assets } = galleryMarkdown(getState().model, entries);
                downloadMarkdown(TITLE, markdown, assets);
              }}
            >
              <FileDown size={14} strokeWidth={1.7} aria-hidden />
              Export Markdown
            </button>
          </div>
        </header>
        {!entries.length && <p className="doc-empty">Pick something from the model to see how a document shows it.</p>}
        {entries.map((e, i) => (
          <Embed
            key={`${i}-${formatRef(e.item)}`}
            item={e.item}
            view={e.view}
            actions={
              <>
                <ViewSwitch item={e.item} view={e.view} model={model} onChange={(view) => setEntries((list) => list.map((x, j) => (j === i ? { ...x, view } : x)))} />
                <button type="button" className="embed-open" aria-label="Remove from the gallery" onClick={() => setEntries((list) => list.filter((_, j) => j !== i))}>
                  <X size={13} strokeWidth={1.8} aria-hidden />
                </button>
              </>
            }
          />
        ))}
        <button ref={addRef} type="button" className="doc-add" onClick={() => setPicking(true)}>
          <Plus size={14} strokeWidth={1.8} aria-hidden />
          Add embed
        </button>
        {picking && <TargetPicker anchor={addRef} types={EMBEDDABLE} onPick={(item) => setEntries((list) => [...list, { item }])} onClose={() => setPicking(false)} />}
      </article>
    </div>
  );
}

function ViewSwitch({ item, view, model, onChange }: { item: ItemRef; view?: string; model: Model; onChange: (view: string) => void }) {
  const views = embedViews(model, item);
  if (views.length < 2) return null;
  const current = views.find((v) => v.id === view)?.id ?? views[0]!.id;
  return (
    <span className="embed-views" role="radiogroup" aria-label="View">
      {views.map((v) => (
        <button key={v.id} type="button" role="radio" aria-checked={v.id === current} className={cx('embed-view', v.id === current && 'is-active')} onClick={() => onChange(v.id)}>
          {v.label}
        </button>
      ))}
    </span>
  );
}
