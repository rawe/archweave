/**
 * The Decisions perspective in the address bar: `#/decisions`, the selected decision as a segment, the element
 * filter as `?about=` and, when it leaves out what is inside the element, `&only=1`, so Back returns to all of
 * them: `#/decisions/use-postgres?about=checkout&only=1`.
 */
export interface DecisionsAddress {
  decisionId?: string;
  decisionAbout?: string;
  /** With `decisionAbout`: only the decisions about the element itself. */
  decisionOnly?: boolean;
}

export function decisionsHash({ decisionId, decisionAbout, decisionOnly }: DecisionsAddress): string {
  return recordHash('decisions', decisionId, decisionAbout, decisionOnly);
}

export function recordHash(view: 'requirements' | 'decisions', id?: string, about?: string, only?: boolean): string {
  const path = id ? `#/${view}/${encodeURIComponent(id)}` : `#/${view}`;
  if (!about) return path;
  return `${path}?about=${encodeURIComponent(about)}${only ? '&only=1' : ''}`;
}

/** The view an address after `#/decisions` names: `segment` is what follows the slash, `query` what follows `?`. */
export function parseDecisionsAddress(segment: string | undefined, query: string): DecisionsAddress {
  const { id, about, only } = parseRecordAddress(segment, query);
  return { decisionId: id, decisionAbout: about, decisionOnly: only };
}

export function parseRecordAddress(segment: string | undefined, query: string) {
  const params = new URLSearchParams(query);
  const about = params.get('about') || undefined;
  return {
    id: segment ? safeDecode(segment) : undefined,
    about,
    only: !!about && params.get('only') === '1',
  };
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
