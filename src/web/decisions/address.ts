/**
 * The Decisions perspective in the address bar: `#/decisions`, the selected decision as a segment and the element
 * filter as `?about=`, so Back returns to both: `#/decisions/use-postgres?about=checkout`.
 */
export interface DecisionsAddress {
  decisionId?: string;
  decisionAbout?: string;
}

export function decisionsHash({ decisionId, decisionAbout }: DecisionsAddress): string {
  const path = decisionId ? `#/decisions/${encodeURIComponent(decisionId)}` : '#/decisions';
  return decisionAbout ? `${path}?about=${encodeURIComponent(decisionAbout)}` : path;
}

/** The view an address after `#/decisions` names: `segment` is what follows the slash, `query` what follows `?`. */
export function parseDecisionsAddress(segment: string | undefined, query: string): DecisionsAddress {
  const about = new URLSearchParams(query).get('about');
  return {
    decisionId: segment ? safeDecode(segment) : undefined,
    decisionAbout: about || undefined,
  };
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
