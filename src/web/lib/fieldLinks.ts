import type { Element } from '../../shared/model.ts';

/** The schemas a field of `schemaId` can link to: every other schema. */
export function fieldLinkTargets(schemas: Element[], schemaId: string): Element[] {
  return schemas.filter((d) => d.id !== schemaId);
}
