import type { ReactNode } from 'react';
import { ArrowUpRight, CircleDashed, FileText, MoveRight, Shapes, Workflow } from 'lucide-react';
import type { DocEmbed } from '../../../shared/model.ts';
import { RequirementIcon } from '../../requirements/glyph.tsx';
import { ListEmbed } from './ListEmbed.tsx';
import { describeRef, type DocLookup, type ItemRef, missingText } from '../../../shared/documents/refs.ts';
import { DecisionIcon } from '../../decisions/glyph.tsx';
import { KindIcon } from '../../lib/kinds.tsx';
import { useStore } from '../../state/store.ts';
import { openRef } from '../openRef.ts';
import { EmbedView, useStill } from './EmbedView.tsx';

const ICON = { size: 14, strokeWidth: 1.6, 'aria-hidden': true } as const;

/** The small line icon for whatever a reference points at. */
export function RefIcon({ item }: { item: ItemRef }) {
  const kind = useStore((s) => (item.type === 'element' ? s.model.elements.find((e) => e.id === item.id)?.kind : undefined));
  if (item.type === 'element') return kind ? <KindIcon kind={kind} size={14} /> : <CircleDashed {...ICON} />;
  if (item.type === 'relation') return <MoveRight {...ICON} />;
  if (item.type === 'flow') return <Workflow {...ICON} />;
  if (item.type === 'diagram') return <Shapes {...ICON} />;
  if (item.type === 'requirement') return <RequirementIcon {...ICON} />;
  if (item.type === 'decision') return <DecisionIcon {...ICON} />;
  return <FileText {...ICON} />;
}

/**
 * The frame around an embedded view: a quiet caption with the item's live name and a way to its original, and a
 * clear sentence in place of the view when the item no longer exists. `actions` go into the caption (a view
 * switch, a menu); they and "Open" are left out when rendering static.
 */
export function EmbedFrame({
  item,
  docs,
  static: isStatic,
  actions,
  children,
}: {
  item: ItemRef;
  docs?: DocLookup;
  static?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const model = useStore((s) => s.model);
  const info = describeRef(model, item, docs);
  const still = useStill(isStatic);
  return (
    <figure className={info.exists ? 'embed' : 'embed is-missing'} data-ref-type={item.type}>
      <figcaption className="embed-cap">
        <RefIcon item={item} />
        <span className="embed-name">{info.name}</span>{' '}
        <span className="embed-kind">{info.label}</span>
        {!still && (
          <span className="embed-actions">
            {actions}
            {info.exists && (
              <button type="button" className="embed-open" onClick={() => openRef(item)}>
                <ArrowUpRight size={13} strokeWidth={1.8} aria-hidden />
                Open
              </button>
            )}
          </span>
        )}
      </figcaption>
      <div className="embed-body">{info.exists ? children : <p className="embed-empty">{missingText(item)}</p>}</div>
    </figure>
  );
}

/** A framed view of an item: what a document places where it embeds something. */
export function Embed({ item, view, docs, static: isStatic, actions }: { item: DocEmbed['item']; view?: string; docs?: DocLookup; static?: boolean; actions?: ReactNode }) {
  if (!('id' in item)) return <ListEmbed item={item} static={isStatic} actions={actions} />;
  return (
    <EmbedFrame item={item} docs={docs} static={isStatic} actions={actions}>
      <EmbedView item={item} view={view} static={isStatic} />
    </EmbedFrame>
  );
}
