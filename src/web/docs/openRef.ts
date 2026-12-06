import type { ItemRef } from '../../shared/docs/refs.ts';
import { navigateToElement, navigateToRelation, openDiagram, openDoc, openFlow, setState } from '../state/store.ts';

/**
 * Goes to the original of a referenced item where it lives: an element in Structure (a data structure in Data),
 * a relation selected in Structure, a flow, a diagram, another document. Always a deliberate jump with its own
 * Back entry, so Back returns to the document it was followed from.
 */
export function openRef(ref: ItemRef) {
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
    case 'doc':
      openDoc(ref.id);
      break;
  }
  setState((s) => ({ navToken: s.navToken + 1 }));
}
