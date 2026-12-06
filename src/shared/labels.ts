/** Words for model vocabulary, shared by the interface and the documents written from the model. */
import type { ElementKind, RelationKind } from './model.ts';

export const KIND_LABEL: Record<ElementKind, string> = {
  system: 'System',
  actor: 'Actor',
  external: 'External system',
  app: 'App',
  service: 'Service',
  component: 'Component',
  module: 'Module',
  store: 'Store',
  queue: 'Queue',
  agent: 'Agent',
  data: 'Data structure',
};

export const RELATION_VERB: Record<RelationKind, string> = {
  uses: 'uses',
  calls: 'calls',
  reads: 'reads',
  writes: 'writes',
  publishes: 'publishes to',
  subscribes: 'subscribes to',
  produces: 'produces',
  consumes: 'consumes',
  references: 'references',
};
