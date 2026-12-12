import type { ItemRef } from '../../shared/docs/refs.ts';
import { navigateToElement, navigateToRelation, openDecision, openRequirement, openDiagram, openDoc, openFlow, setState } from '../state/store.ts';

/**
 * Goes to the original of a referenced item where it lives: an element on the Architecture Map (a schema in Schemas),
 * a relation selected on the Architecture Map, a flow, a diagram, a requirement, a decision or a document. Always a deliberate jump with its own
 * Back entry, so Back returns to the document it was followed from. A `block` of a document is scrolled to and
 * highlighted, the way the agent's `focus_ui` shows one, on the open page too.
 */
export function openRef(ref: ItemRef, block?: string) {
  switch (ref.type) {
    case 'element':
      return navigateToElement(ref.id);
    case 'relation':
      return navigateToRelation(ref.id);
    case 'flow':
      openFlow(ref.id);
      break;
    case 'diagram':
      openDiagram(ref.id);
      break;
    case 'requirement':
      return openRequirement(ref.id);
    case 'decision':
      return openDecision(ref.id);
    case 'doc':
      openDoc(ref.id, block);
      break;
  }
  setState((s) => ({ navToken: s.navToken + 1 }));
}
