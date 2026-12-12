import type { Element } from '../../shared/model.ts';

/** The schemas a field of `structureId` can link to: every other schema. */
export function fieldLinkTargets(data: Element[], structureId: string): Element[] {
  return data.filter((d) => d.id !== structureId);
}
