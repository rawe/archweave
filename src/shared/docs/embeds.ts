/**
 * The views a document can show a referenced item through. Which views exist depends on what the item is,
 * so the list is computed from the model; the first one is the default. A document stores the view's id
 * beside the reference and `resolveView` falls back to the default when the item changed kind under it.
 */
import type { ItemRef, RefModel } from './refs.ts';

export const EMBED_VIEW_IDS = ['image', 'sequence', 'steps', 'fields', 'example', 'card', 'children', 'relations', 'decisions'] as const;
export type EmbedViewId = (typeof EMBED_VIEW_IDS)[number];

export interface EmbedViewInfo {
  id: EmbedViewId;
  label: string;
}

const LABELS: Record<EmbedViewId, string> = {
  image: 'Image',
  sequence: 'Sequence',
  steps: 'Steps',
  fields: 'Fields',
  example: 'Example',
  card: 'Card',
  children: 'Children',
  relations: 'Relations',
  decisions: 'Decisions',
};

const views = (...ids: EmbedViewId[]): EmbedViewInfo[] => ids.map((id) => ({ id, label: LABELS[id] }));

/** The views valid for the item, default first; empty when it does not exist or cannot be embedded (a document). */
export function embedViews(model: RefModel, ref: ItemRef): EmbedViewInfo[] {
  switch (ref.type) {
    case 'diagram':
      return model.diagrams.some((d) => d.id === ref.id) ? views('image') : [];
    case 'flow':
      return model.flows.some((f) => f.id === ref.id) ? views('sequence', 'steps') : [];
    case 'relation':
      return model.relations.some((r) => r.id === ref.id) ? views('card') : [];
    case 'requirement':
      return model.requirements.some((r) => r.id === ref.id) ? views('card') : [];
    case 'decision':
      return model.decisions.some((d) => d.id === ref.id) ? views('card') : [];
    case 'element': {
      const el = model.elements.find((e) => e.id === ref.id);
      if (!el) return [];
      return el.kind === 'schema' ? views('fields', 'example', 'card', 'decisions') : views('card', 'children', 'relations', 'decisions');
    }
    case 'doc':
      return [];
  }
}

/** The stored view when it is still valid for the item, otherwise the item's default; undefined when nothing can be shown. */
export function resolveView(model: RefModel, ref: ItemRef, view: string | undefined): EmbedViewId | undefined {
  const valid = embedViews(model, ref);
  return (valid.find((v) => v.id === view) ?? valid[0])?.id;
}
