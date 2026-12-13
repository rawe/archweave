/**
 * Words for the product's vocabulary, shared by the interface, the help and the documents written from the model.
 * Visible names are written here once; the glossary in AGENTS.md says what each one means.
 */
import { VIEW_KEYS, type ElementKind, type RelationKind, type ViewKey } from './model.ts';

/** The umbrella terms. */
export const TERMS = {
  /** Everything the views hold: elements, relations, schemas, flows, requirements, decisions, diagrams, documents. */
  content: 'Architecture Content',
  /** The one shared model behind every view, read and changed by the browser and by agents over MCP. */
  model: 'Architecture Model',
  /** The tabs. */
  views: 'Views',
} as const;

export interface ViewInfo {
  /** The full name: tab, heading, help, exports and agent guidance all use it. */
  name: string;
  /** One sentence on what the view holds, shown as the tab's tooltip, in the view's help and in the help sheet. */
  summary: string;
}

/** The views by stable key, in tab order. The key is the contract; the name is what people read. */
export const VIEWS: Record<ViewKey, ViewInfo> = {
  map: {
    name: 'Architecture Map',
    summary: 'A zoomable map of the components and their relations. Open an element to see what is inside it.',
  },
  requirements: {
    name: 'Requirements',
    summary: 'What must hold, for the whole project or for specific elements.',
  },
  decisions: {
    name: 'Decisions',
    summary: 'The choices behind the design, and the questions and assumptions still to settle.',
  },
  schemas: {
    name: 'Schemas',
    summary: 'Definitions of fields, types and references for entities, messages and payloads. The shape of data, never the data itself.',
  },
  flows: {
    name: 'Flows',
    summary: 'How elements work together, step by step.',
  },
  diagrams: {
    name: 'Diagrams',
    summary: 'Drawings made separately to explain one idea. Their shapes can link to the model.',
  },
  docs: {
    name: 'Documents',
    summary: 'Pages about the architecture, with live views of the model inside.',
  },
};

/** The views in tab order with their keys. */
export const VIEW_LIST: (ViewInfo & { key: ViewKey })[] = VIEW_KEYS.map((key) => ({ key, ...VIEWS[key] }));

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
  schema: 'Schema',
};

/** One short sentence per kind: what it stands for. Shown in the map's help and in the agents' modeling guide. */
export const KIND_MEANING: Record<ElementKind, string> = {
  system: 'A whole product, when one repository holds several.',
  actor: 'A person or role who uses the system.',
  external: 'A third-party system outside your code.',
  app: 'Something deployed and run: web app, CLI, worker.',
  service: 'A backend service or API.',
  component: 'A cohesive part inside an app or service.',
  module: 'A unit of code: package, folder, class cluster.',
  store: 'Where data is kept: database, cache, bucket.',
  queue: 'Where messages pass: topic, stream, event bus.',
  agent: 'An AI agent or other LLM-driven actor.',
  schema: 'The shape of data: entity, payload, event, table, config.',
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
