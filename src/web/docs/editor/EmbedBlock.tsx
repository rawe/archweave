import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { useState } from 'react';
import { Captions, SlidersHorizontal } from 'lucide-react';
import type { DocEmbed } from '../../../shared/model.ts';
import { cx } from '../../lib/dom.ts';
import { useStore } from '../../state/store.ts';
import { Embed } from '../embeds/EmbedFrame.tsx';
import { ListDialog } from './ListDialog.tsx';
import { ViewSwitch } from '../embeds/ViewSwitch.tsx';

/** An embed block in the editor: the live view, its view switch, an optional caption and the way to the original. */
export function EmbedBlock({ node, updateAttributes, selected }: ReactNodeViewProps) {
  const model = useStore((s) => s.model);
  const [configuring, setConfiguring] = useState(false);
  const item = node.attrs.item as DocEmbed['item'] | null;
  const view = (node.attrs.view as string | null) ?? undefined;
  const caption = node.attrs.caption as string | null;
  if (!item) return <NodeViewWrapper />;
  return (
    <NodeViewWrapper className={cx('page-embed', selected && 'is-selected')} data-drag-handle="">
      <Embed
        item={item}
        view={view}
        actions={
          <>
            {'id' in item ? (
              <ViewSwitch item={item} view={view} model={model} onChange={(v) => updateAttributes({ view: v })} />
            ) : (
              <button type="button" className="embed-open" onClick={() => setConfiguring(true)}>
                <SlidersHorizontal size={13} strokeWidth={1.8} aria-hidden />
                Edit list
              </button>
            )}
            <button
              type="button"
              className={cx('embed-open', caption !== null && 'is-on')}
              aria-pressed={caption !== null}
              aria-label={caption !== null ? 'Remove caption' : 'Add caption'}
              title={caption !== null ? 'Remove caption' : 'Add caption'}
              onClick={() => updateAttributes({ caption: caption !== null ? null : '' })}
            >
              <Captions size={14} strokeWidth={1.7} aria-hidden />
            </button>
          </>
        }
      />
      {configuring && !('id' in item) && (
        <ListDialog
          type={item.type}
          initial={item}
          onClose={() => setConfiguring(false)}
          onSave={(list) => {
            updateAttributes({ item: list });
            setConfiguring(false);
          }}
        />
      )}
      {caption !== null && (
        <textarea
          rows={1}
          maxLength={400}
          className="page-embed-caption"
          value={caption}
          placeholder="Caption"
          aria-label="Caption"
          autoFocus={caption === ''}
          onChange={(e) => updateAttributes({ caption: e.target.value.replace(/\n/g, ' ') })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
        />
      )}
    </NodeViewWrapper>
  );
}
