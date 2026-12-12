import { createContext, useContext } from 'react';
import { resolveView } from '../../../shared/documents/embeds.ts';
import type { ItemRef } from '../../../shared/documents/refs.ts';
import { SequenceDiagram } from '../../flows/SequenceDiagram.tsx';
import { useStore } from '../../state/store.ts';
import { DataExample, DataFields, DecisionCard, DiagramImage, ElementCard, ElementChildren, ElementDecisionList, ElementRelations, FlowSteps, RelationCard, RequirementCard } from './views.tsx';

/** The width of the document column; static sequence diagrams are scaled down to it. */
export const DOC_COLUMN = 760;

/** Set by the export helpers around what they render, so embeds inside a concept's document render static without being told. */
export const StaticRender = createContext(false);

export function useStill(prop: boolean | undefined): boolean {
  return useContext(StaticRender) || !!prop;
}

/**
 * A model item shown through one of its views (see `embedViews`), read-only and live: it re-renders whenever the
 * item changes. A view that no longer fits the item falls back to the item's default; a missing item renders
 * nothing, and the frame around it says so.
 */
export function EmbedView({ item, view, static: isStatic }: { item: ItemRef; view?: string; static?: boolean }) {
  const model = useStore((s) => s.model);
  const still = useStill(isStatic);
  const resolved = resolveView(model, item, view);
  if (!resolved) return null;
  switch (item.type) {
    case 'diagram':
      return <DiagramImage diagram={model.diagrams.find((d) => d.id === item.id)!} still={still} />;
    case 'flow': {
      const flow = model.flows.find((f) => f.id === item.id)!;
      if (resolved === 'steps' || !flow.steps.length) return <FlowSteps flow={flow} />;
      // In a document the diagram scrolls sideways when wide; on paper it shrinks to the column.
      return (
        <div className="embed-sequence" data-raster="">
          <SequenceDiagram flow={flow} readOnly maxWidth={still ? DOC_COLUMN - 2 : undefined} />
        </div>
      );
    }
    case 'relation':
      return <RelationCard rel={model.relations.find((r) => r.id === item.id)!} />;
    case 'element': {
      const el = model.elements.find((e) => e.id === item.id)!;
      if (resolved === 'fields') return <DataFields el={el} />;
      if (resolved === 'example') return <DataExample el={el} />;
      if (resolved === 'children') return <ElementChildren el={el} />;
      if (resolved === 'relations') return <ElementRelations el={el} />;
      if (resolved === 'decisions') return <ElementDecisionList el={el} />;
      return <ElementCard el={el} />;
    }
    case 'requirement':
      return <RequirementCard requirement={model.requirements.find((d) => d.id === item.id)!} />;
    case 'decision':
      return <DecisionCard decision={model.decisions.find((d) => d.id === item.id)!} />;
    case 'doc':
      return null;
  }
}
