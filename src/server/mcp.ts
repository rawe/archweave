import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { diagramLints } from '../shared/diagram/lints.ts';
import { buildScene } from '../shared/diagram/scene.ts';
import { LIGHT_THEME } from '../shared/diagram/theme.ts';
import { filterDecisionRecords, filterRequirements } from '../shared/recordFilter.ts';
import { NEEDS_ATTENTION } from '../shared/decisions.ts';
import {
  type ChangeResult,
  ChangeSet,
  CODE_EXPECTED_KINDS,
  type CodeRef,
  type Decision,
  DecisionStatus,
  type Diagram,
  ElementKind,
  type FocusRequest,
  Id,
  type JournalEntry,
  type Model,
  normalizeCodePath,
  ViewKey,
  RequirementStatus,
  type UiState,
} from '../shared/model.ts';
import { ancestorsOf, descendantsOf, projectMap } from '../shared/projection.ts';
import { prepareChanges } from './arrange.ts';
import { diagramOutline, diagramSelection } from './diagramViews.ts';
import { docContext, documentDetail, documentEntry } from './docViews.ts';
import { pageMarkdown } from '../shared/documents/pageExport.ts';
import { EXPORT_FORMATS, exportModel } from './export.ts';
import { EMPTY_MODEL_HINT, GUIDE_DESCRIPTION, GUIDE_TOPICS, INSTRUCTIONS } from './guide.ts';
import { PLAYBOOKS } from './playbooks.ts';
import { PUBLISHED_DIR, publishPages, TREE_FILE } from './publish.ts';
import { renderDiagramPng } from './render.ts';
import { ownedRefs, repairCodeLinks } from './repair.ts';
import { PathError, type Repo } from './repo.ts';
import type { Session } from './session.ts';
import type { StaleLinks, Verdict } from './stale.ts';
import type { Store } from './store.ts';
import { didYouMean } from './suggest.ts';
import { compact, decisionEntry, diagramEntry, ModelView, THREAD_ID_CAP } from './views.ts';
import { VIEW_LIST } from '../shared/labels.ts';

/** The view keys with the names the human reads where they differ, for tool descriptions. */
const VIEW_KEY_LIST = VIEW_LIST.map((v) => (v.name.toLowerCase() === v.key ? v.key : `${v.key} (${v.name})`)).join(', ');

export interface McpDeps {
  store: Store;
  session: Session;
  repo: Repo;
  stale: StaleLinks;
  /** The data directory, where `publish_documents` writes `published/`. */
  dataDir: string;
  version: string;
  /** Where the human opens the UI, for hints when no browser is connected. */
  uiUrl: string;
}

/** Handles one HTTP request to /mcp in stateless mode: a fresh server and transport per request. */
export async function handleMcpRequest(request: Request, deps: McpDeps): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed: this server is stateless, use POST.' }, id: null }), {
      status: 405,
      headers: { 'content-type': 'application/json', allow: 'POST' },
    });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error: invalid JSON' }, id: null }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  }
  deps.session.touchAgent(clientNameFrom(body));
  const server = createMcpServer(deps);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request, { parsedBody: body });
  } finally {
    void server.close();
  }
}

function clientNameFrom(body: unknown): string | undefined {
  const messages = Array.isArray(body) ? body : [body];
  for (const m of messages) {
    if (m && typeof m === 'object' && (m as { method?: unknown }).method === 'initialize') {
      const name = (m as { params?: { clientInfo?: { name?: unknown } } }).params?.clientInfo?.name;
      if (typeof name === 'string') return name;
    }
  }
  return undefined;
}

function ok(value: unknown): CallToolResult {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }] };
}

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/** Agent clients scale larger images down or refuse them: a rendered diagram stays within this many pixels on its long edge. */
export const MAX_IMAGE_EDGE = 1568;
const IMAGE_PADDING = 32;

export function createMcpServer(deps: McpDeps): McpServer {
  const { store, session, repo, stale } = deps;
  const server = new McpServer({ name: 'archweave', version: deps.version }, { instructions: INSTRUCTIONS });
  const view = () => new ModelView(store.snapshot().model);

  server.registerTool(
    'get_guide',
    {
      title: 'Guide',
      description: GUIDE_DESCRIPTION,
      inputSchema: { topic: z.enum(Object.keys(GUIDE_TOPICS) as [string, ...string[]]).optional().describe('Default "modeling".') },
      annotations: readOnly,
    },
    async ({ topic }) => ok(GUIDE_TOPICS[topic ?? 'modeling']),
  );

  // One prompt per playbook: clients that surface prompts offer them to the human as slash commands.
  for (const playbook of PLAYBOOKS) {
    server.registerPrompt(
      playbook.name,
      {
        title: playbook.title,
        description: playbook.description,
        argsSchema: { details: z.string().optional().describe('Anything specific: the area, the feature, the idea.') },
      },
      ({ details }) => ({
        messages: [
          {
            role: 'user',
            content: { type: 'text', text: [playbook.prompt, details?.trim(), `Follow this ArchWeave playbook:\n\n${playbook.body}`].filter(Boolean).join('\n\n') },
          },
        ],
      }),
    );
  }

  server.registerTool(
    'get_context',
    {
      title: 'What the human is looking at',
      description:
        'Returns what the human is doing in ArchWeave right now: the view they are in (`perspective`, the view\'s key: structure is the Architecture Map, data is Data Structures, docs is Documents) and its scope (with breadcrumb), what is visible there (on the Architecture Map: the scope\'s children, outside neighbors marked `neighbor: true`, and `visibleRelations`, the threads drawn between them with the underlying relation ids; in Data Structures: `dataView`, either the catalog of all data structures by owner or the focused one with its fields, the data structures it references and that reference it, and the elements using it by verb; in Diagrams: `diagram`, the open diagram as get_element returns it, or `diagrams`, the list, when none is open; in Documents: `document`, the open document with its heading outline, and `docSelection`, what the human selected in it: {blockId, block (the block\'s Markdown as stored), text (as seen), markdown (the selection as written in the block), occurrence (which match of `markdown` in the block, 1-based), matches, before, after}, or `caret: true` with the block the caret is in; edit it with apply_changes `documents: [{id, replaceText: [{block, find: markdown, replace, occurrence, expect: block}]}]`), the selected elements and relations expanded in full (in Diagrams also `shapes` and `connectors`: the selected ones in full, a linked shape with its element) (code refs, notes, children, relations in and out, flows, data and applicable requirements; in Requirements `requirement` and `requirementFilter`; in Decisions `decision`, the selected decision in full, and `decisionFilter`, the element whose decisions the list shows), open notes across the model, `openDecisions` (open and assumed decisions across the model, newest first, at most 20), the changes the human made since your last get_context or apply_changes (the 20 most recent; `olderHumanChangesOmitted` counts the rest, which get_changes lists), and how many code links are stale. `ui.reportedAt` says when the browser reported this view; when no browser is connected, `uiHint` says the view may be out of date. Call this first whenever a request says "this", "here", "the selected" or otherwise refers to what the human sees.',
      annotations: { ...readOnly, idempotentHint: false },
    },
    async () => {
      const snapshot = store.snapshot();
      const v = new ModelView(snapshot.model);
      const ui = session.uiState;
      const reportedAt = session.uiReportedAt;
      const scope = ui.scopeId ? v.byId.get(ui.scopeId) : undefined;
      const flow = ui.flowId ? v.flowsById.get(ui.flowId) : undefined;
      const selectedElements = ui.selectedElementIds.map((id) => v.expandElement(id) ?? { id, missing: true });
      const selectedRelations = ui.selectedRelationIds.map((id) => v.expandRelation(id) ?? { id, missing: true });
      const diagram = ui.perspective === 'diagrams' && ui.diagramId ? snapshot.model.diagrams.find((d) => d.id === ui.diagramId) : undefined;
      const drawn = diagram ? diagramSelection(snapshot.model, diagram, ui.selectedShapeIds) : undefined;
      const humanChanges = recentHumanChanges(store.journal({ since: session.agentCursor, actor: 'human' }));
      const staleCount = (await stale.check(snapshot.model)).length;
      session.advanceAgentCursor(snapshot.revision);
      const nothingSelected =
        !selectedElements.length &&
        !selectedRelations.length &&
        !drawn?.shapes.length &&
        !drawn?.connectors.length &&
        !(ui.perspective === 'docs' && ui.docSelection) &&
        !(ui.perspective === 'requirements' && ui.requirementId) &&
        !(ui.perspective === 'decisions' && ui.decisionId);
      const browserConnected = session.browserCount > 0;
      const uiHint = browserConnected
        ? undefined
        : reportedAt
          ? `No browser is connected; this is what the human last looked at ${timeAgo(reportedAt)} ago (${reportedAt}). It may be out of date.`
          : `No browser has reported a view yet. Ask the human to open ${deps.uiUrl}.`;
      return ok({
        revision: snapshot.revision,
        browserConnected,
        ui: {
          perspective: ui.perspective,
          ...(reportedAt ? { reportedAt } : {}),
          scope: scope ? compact(scope) : ui.scopeId ? { id: ui.scopeId, missing: true } : 'top level',
          breadcrumb: scope ? [...ancestorsOf(scope.id, v.byId), scope].map((e) => ({ id: e.id, name: e.name })) : [],
          ...(ui.perspective === 'docs' && ui.docId ? { docId: ui.docId } : {}),
          ...(ui.perspective === 'docs' ? docContext(snapshot.model, ui) : {}),
          ...(flow ? { flow: { id: flow.id, name: flow.name, summary: flow.summary || undefined, steps: flow.steps.map((s, i) => ({ step: i + 1, from: s.from, to: s.to, label: s.label, dataIds: s.dataIds.length ? s.dataIds : undefined })) } } : {}),
          ...visibleIn(v, ui, scope?.id),
        },
        ...(uiHint ? { uiHint } : {}),
        selection: { elements: selectedElements, relations: selectedRelations, ...(drawn ? drawn : {}) },
        ...(nothingSelected ? { hint: 'Nothing is selected. If the request refers to something specific, ask the human to select it in ArchWeave, or work from the scope and visible elements.' } : {}),
        openNotes: openNotes(snapshot.model),
        ...openDecisions(v),
        ...humanChanges,
        staleLinks: staleCount,
      });
    },
  );

  server.registerTool(
    'get_model',
    {
      title: 'Model outline',
      description:
        'Returns an outline of the architecture: nested elements as {id, kind, name, summary, status, childCount, dataCount, children} starting at the top level or at `scopeId`, `depth` levels deep. `childCount` counts non-data children and `dataCount` the data structures an element owns; `children` is present only above the depth limit, so call again with a deeper `scopeId` or `depth` to expand. `relations` shows connectivity at the level returned: a single relation between two listed elements appears as itself (with `id`); relations between their descendants are lifted to the listed ancestors and merged into threads {from, to, count, relationIds (at most 10), kinds}. With `scopeId`, connections to elements outside the scope are lifted to outside `neighbors`, as on the diagram. `counts` covers the whole model, per kind including data. Data structures are left out of the outline unless `includeData` is true. `diagrams` lists every diagram as {id, name, summary, shapes} (shape count); read one with get_element. `documents` lists every document (page) as {id, name, summary, parent, blocks}; read one with get_document. `counts.decisions` counts the decisions per status; list them with list_decisions. Use list_requirements for the constraints counted in `counts.requirements`.',
      inputSchema: {
        scopeId: Id.optional().describe('Element whose inside to outline. Omit for the whole system.'),
        depth: z.number().int().min(1).max(10).optional().describe('Levels of nesting to include. Default 2.'),
        kinds: z.array(ElementKind).optional().describe('Only list elements of these kinds (their filtered-out parents are skipped, not their children).'),
        includeData: z.boolean().optional().describe('Include data structures (kind "data"). Default false.'),
      },
      annotations: readOnly,
    },
    async ({ scopeId, depth, kinds, includeData }) => {
      const v = view();
      if (scopeId && !v.byId.has(scopeId)) throw new Error(`Unknown element \`${scopeId}\`.${didYouMean(scopeId, v.byId.values())}`);
      const outline = v.outline({ scopeId, depth: depth ?? 2, kinds, includeData: includeData ?? false });
      return ok(!v.model.elements.length && EMPTY_MODEL_HINT ? { ...outline, hint: EMPTY_MODEL_HINT } : outline);
    },
  );

  server.registerTool(
    'get_element',
    {
      title: 'Element in full',
      description:
        'Returns one element in full: all fields, code refs, notes, parent chain, children, relations in and out (with the other end\'s name), flows it takes part in, the data it touches (for a data structure: who uses it and which fields reference it), the `diagrams` that show it, the `documents` that mention it (with the block ids), and `decisions`: those about it or about one of its ancestors, then the project-wide ones ({id, title, status, on: the ancestor, when inherited, projectWide: true for one about the whole project}), which bind it, plus `decisionsInside`, how many more are about elements inside it. The same scope rules apply to `requirements` and `requirementsInside`. Also accepts a relation, flow, diagram, document, requirement or decision id. Requirements and decisions include links to each other. A decision comes in full: `about` with names and kinds, `context`, `outcome`, `supersededBy` and `supersedes` with titles, `author`, `createdAt`, `decidedAt`, and the `documents` that mention it. A diagram comes as an outline: `direction`, `counts`, `shapes` nested in their groups (each with `label`, what it shows; `text` only when its own text replaces a linked name; `detail`; `link` {type, id, name, and for elements kind and status}; the style properties set on it; `at: [x, y, w, h]`), `connectors` with the properties set on them, and `lints`, the problems a reviewer would see.',
      inputSchema: {
        id: z.string().min(1).describe('Element, relation, flow, diagram, document, requirement or decision id.'),
        type: z.enum(['requirement', 'decision']).optional().describe('Select a requirement or decision explicitly when multiple items share an id.'),
      },
      annotations: readOnly,
    },
    async ({ id, type }) => {
      const v = view();
      const diagram = v.model.diagrams.find((d) => d.id === id);
      const doc = v.model.documents.find((d) => d.id === id);
      if (type) {
        const record = type === 'requirement' ? v.expandRequirement(id) : v.expandDecision(id);
        const collection = type === 'requirement' ? v.model.requirements : v.model.decisions;
        if (!record) throw new Error(`Unknown ${type} \`${id}\`.${didYouMean(id, collection.map((d) => ({ id: d.id, name: d.title })))}`);
        return ok(record);
      }
      const found =
        v.expandElement(id) ?? v.expandRelation(id) ?? flowDetail(v, id) ?? (diagram && diagramOutline(v.model, diagram)) ??
        (doc && documentDetail(v.model, doc)) ?? v.expandDecision(id) ?? v.expandRequirement(id);
      if (!found) {
        const records = [...v.model.decisions, ...v.model.requirements].map((d) => ({ id: d.id, name: d.title }));
        const choices = [...v.byId.values(), ...v.relationsById.values(), ...v.flowsById.values(), ...v.model.diagrams, ...v.model.documents, ...records];
        throw new Error(`No element, relation, flow, diagram, document, decision or requirement \`${id}\`.${didYouMean(id, choices)}`);
      }
      return ok(found);
    },
  );

  server.registerTool(
    'get_document',
    {
      title: 'Document in full',
      description:
        'Returns one document (page): {id, name, summary, parent, children, blocks: [{id, md | embed, sources}], markdown (the whole body, embeds as `![caption](archweave:<type>/<id>?view=…)` lines), linkedFrom (documents linking here, with block ids), lints (links, embeds and sources whose target is gone)}. Block ids are what apply_changes `documents` patches address. Without `id`, lists every document.',
      inputSchema: { id: Id.optional().describe('Document id. Omit to list the documents.') },
      annotations: readOnly,
    },
    async ({ id }) => {
      const { model } = store.snapshot();
      if (!id) return ok({ documents: model.documents.map(documentEntry) });
      const doc = model.documents.find((d) => d.id === id);
      if (!doc) throw new Error(`Unknown document \`${id}\`.${didYouMean(id, model.documents)}`);
      return ok(documentDetail(model, doc));
    },
  );

  server.registerTool(
    'list_requirements',
    {
      title: 'Requirements',
      description:
        'List constraints, newest edits first, with their element and decision links. Proposed means under consideration. Accepted means binding, with no assertion about implementation. Omit filters for the full list. Use get_element on an element for requirements inherited from ancestors or the project.',
      inputSchema: {
        about: Id.optional().describe('Element id to narrow the list to.'),
        includeInside: z.boolean().optional().describe('With about, also include descendants. Default true.'),
        status: z.array(RequirementStatus).optional().describe('Only these statuses. Counts are before this filter.'),
        query: z.string().optional().describe('Match all words in id, title, description or names of linked elements.'),
      },
      annotations: readOnly,
    },
    async ({ about, includeInside, status, query }) => {
      const v = view();
      if (about && !v.byId.has(about)) throw new Error(`Unknown element \`${about}\`.${didYouMean(about, v.byId.values())}`);
      const matches = filterRequirements(v.model, { about, only: includeInside === false, query });
      const requirements = matches
        .filter((r) => !status?.length || status.includes(r.status))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title))
        .map((r) => ({ ...r, about: r.about.map((id) => v.ref(id)), decisions: r.decisions.map((id) => decisionEntry(v.decisionsById.get(id)!)) }));
      return ok({ requirements, counts: v.statusCounts(matches) });
    },
  );

  server.registerTool(
    'list_decisions',
    {
      title: 'Decisions',
      description:
        'Lists the recorded decisions: questions that came up and how they were settled, so they are not asked again. Each as {id, title, status, about: [{id, name}], context, outcome, supersededBy, author, decidedAt}, newest first; `counts` gives the matches per status before the `status` filter. Statuses: open (needs a decision), assumed (assumed to keep going, not confirmed), decided (settled and binding: follow it), superseded (replaced by `supersededBy`), dropped (no longer relevant, or the assumption was rejected). `about` narrows to the decisions about an element and, unless `includeInside` is false, about elements inside it; decisions about its ancestors bind it too, and get_element lists them. get_element with a decision id adds the decisions it replaced and the documents that mention it.',
      inputSchema: {
        about: Id.optional().describe('Only decisions about this element. Omit for all decisions, including those about the whole project.'),
        includeInside: z.boolean().optional().describe('With `about`: also decisions about elements inside it. Default true.'),
        status: z.array(DecisionStatus).optional().describe('Only these statuses. Default all.'),
        query: z.string().optional().describe('Match all words in id, title, context, outcome or names of linked elements.'),
      },
      annotations: readOnly,
    },
    async ({ about, includeInside, status, query }) => {
      const v = view();
      if (about && !v.byId.has(about)) throw new Error(`Unknown element \`${about}\`.${didYouMean(about, v.byId.values())}`);
      let found = filterDecisionRecords(v.model, { about, only: includeInside === false, query });
      const counts = v.statusCounts(found);
      if (status?.length) found = found.filter((d) => status.includes(d.status));
      const newest = [...found].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return ok({ decisions: newest.map((d) => decisionListEntry(v, d)), counts });
    },
  );

  server.registerTool(
    'search',
    {
      title: 'Search the model',
      description:
        'Finds elements whose name, id, summary, description, tags, technology, field names or code paths contain all words of `query`, diagrams whose name, id, summary or shape and connector texts do, documents whose name, id, summary or text do, requirements whose title, id or description do, and decisions whose title, id, context or outcome do. Returns compact elements, diagrams ({type: "diagram", id, name, summary, shapes}), documents ({type: "document", id, name, summary, blocks}) and records ({type: "decision" or "requirement", id, title, status}), best matches first, each with where it matched. With `kinds`, only elements of those kinds.',
      inputSchema: {
        query: z.string().min(1).describe('Words to look for, e.g. "order payload" or "src/billing".'),
        kinds: z.array(ElementKind).optional().describe('Only these element kinds.'),
        limit: z.number().int().min(1).max(100).optional().describe('Default 20.'),
      },
      annotations: readOnly,
    },
    async ({ query, kinds, limit }) => ok(view().search(query, { kinds, limit: limit ?? 20 })),
  );

  server.registerTool(
    'find_by_code',
    {
      title: 'Find model entries by code path',
      description:
        'Returns the elements, relations and flow steps whose code refs touch the given files or directories (a directory matches everything below it, and a ref to a directory matches files inside it), with the current check of every returned ref: `check` is "ok", "moved" (the linked text now sits elsewhere in the file; `suggestion` has the new startLine/endLine), "changed" (the linked text was edited; `suggestion`, when present, is where the symbol is now) or another stale reason (missing-file, line-out-of-range, symbol-not-found, symbol-outside-range). `codeLinks` counts the refs per check. Call this right after changing code: run check_code_links with `repair: true` to re-anchor moved links, and look at changed ones yourself. Paths with nothing linked are listed in `unmatchedPaths`.',
      inputSchema: { paths: z.array(z.string().min(1)).min(1).describe('Repo-relative paths ("src/orders/service.ts", "src/billing"). Absolute paths inside the repository are accepted.') },
      annotations: readOnly,
    },
    async ({ paths }) => {
      const normalized = paths.map((p) => {
        try {
          return repo.normalize(p);
        } catch (error) {
          if (error instanceof PathError) throw new Error(`${error.message}. Use paths relative to the repository root.`);
          throw error;
        }
      });
      // Stored paths are compared in their repo-relative form, so refs stored with an absolute path inside the repository match too.
      const storedForm = (path: string) => {
        try {
          return repo.normalize(path);
        } catch {
          return normalizeCodePath(path);
        }
      };
      const found = view().findByCode(normalized, storedForm);
      const refs = [...found.elements, ...found.relations, ...found.flowSteps].flatMap((owner) => owner.codeRefs);
      const verdicts = new Map((await stale.inspect(refs.map((ref) => ({ ref })))).map((v) => [v.ref, v]));
      const counts: Record<string, number> = {};
      const annotate = (list: CodeRef[]) =>
        list.map((ref) => {
          const { reason, suggestion }: Verdict = verdicts.get(ref) ?? {};
          const check = reason ?? 'ok';
          counts[check] = (counts[check] ?? 0) + 1;
          return { ...ref, check, ...(suggestion ? { suggestion } : {}) };
        });
      const result = {
        elements: found.elements.map((e) => ({ ...e, codeRefs: annotate(e.codeRefs) })),
        relations: found.relations.map((r) => ({ ...r, codeRefs: annotate(r.codeRefs) })),
        flowSteps: found.flowSteps.map((s) => ({ ...s, codeRefs: annotate(s.codeRefs) })),
        unmatchedPaths: found.unmatchedPaths,
        codeLinks: counts,
      };
      const hints = [
        counts.moved ? `${counts.moved} moved: call check_code_links with repair: true to re-anchor them.` : '',
        refs.length - (counts.ok ?? 0) - (counts.moved ?? 0) ? 'Look at the other stale refs in the code and fix them with apply_changes (re-send a ref without its digest in addCodeRefs to accept it as is).' : '',
      ].filter(Boolean);
      return ok(hints.length ? { ...result, hint: hints.join(' ') } : result);
    },
  );

  server.registerTool(
    'apply_changes',
    {
      title: 'Change the model',
      description: `Applies one change set to the model as the agent, atomically: if any entry is invalid nothing is applied and the error names the entry (with "did you mean" suggestions for unknown ids). Returns the new revision, the ids created, updated and removed, and warnings. With \`dryRun: true\` it validates and returns the same result (with the revision it would get) without applying anything.

Semantics:
- \`summary\` (required): one line the human reads in the activity feed, e.g. "Model checkout components".
- \`elements\`, \`relations\`, \`flows\`: upserts. With an existing \`id\` only the fields you send change. Without an id, or with an id that does not exist yet, the entry is created; new elements need \`kind\` and \`name\`, new relations \`from\` and \`to\`, new flows \`name\`. Element and flow ids are generated as slugs of the name, relation ids as "<from>-<kind>-<to>"; supplying your own readable id is fine. Give your own ids when later entries in the same change set refer to them; entries can refer to elements created in the same change set.
- Lists you send (codeRefs, fields, tags, notes, steps, dataIds) replace the stored list. For small corrections use the additive helpers instead:
  - elements and relations: \`addCodeRefs\` (appended; a ref already there, same path+symbol+lines, is not duplicated but re-sealed and takes the sent \`note\`), \`removeCodeRefs\` ([{path, symbol?, startLine?}]: all refs to the path, or only those with that symbol and/or start line);
  - elements: \`setFields\` ([{name, type?, optional?, description?, ref?}]: upsert by name, only given properties change, \`ref: null\` clears), \`removeFields\` (names), \`addNotes\` (texts), \`resolveNotes\` (note ids);
  - flows: \`updateSteps\` ([{index, ...properties, addCodeRefs?, removeCodeRefs?}]), \`insertSteps\` ([{index, step}], inserted before that index; index = step count appends), \`removeSteps\` (indices). Indices are 0-based (step number − 1) and refer to the steps before this patch.
  Within one entry a full list is applied first, then removals, then additions and updates. A helper that names something missing is an error.
- \`parentId: null\` moves an element to the top level. Containment cycles are rejected.
- New elements default to status "built" when they have code refs or are of a kind without code (actor, external, system), otherwise "planned".
- Code refs with a line range are sealed by the server (\`digest\`, a hash of the linked lines) so later checks can tell moved code from edited code. A ref written without a digest is sealed to the current text: re-send a ref without its digest (in \`addCodeRefs\`) to accept edited code as still right. A ref resent exactly as read (same location and digest) keeps its seal. A digest sent with a new location claims the code there is the sealed text; when it is not, the change set is rejected. A ref that is stale already when written comes back as a warning.
- \`expectedRevision\`: the revision you read; when the model has changed since, nothing is applied and you get an error. Optional.
- \`remove\` deletes by id. Removing an element also removes its descendants, attached relations and the flow steps that touch it.
- \`dataIds\` and field \`ref\`s you send must name data structures (kind "data"); otherwise the change set is rejected. References broken by a removal, or by an element no longer being of kind "data", are cleaned up with a warning.
- Code ref paths are stored normalized (repo-relative, forward slashes, no "./"); an absolute path inside the repository is made relative, a path outside it is an error.
- Do not send \`layout\`.

Diagrams (read get_guide with topic "diagrams" first for the vocabulary and conventions):
- \`diagrams\`: upserts by \`id\`; a new diagram needs \`name\`. \`shapes\` / \`connectors\` are full lists replacing the stored ones; \`setShapes\` / \`setConnectors\` upsert single entries by id (only given properties change, \`null\` clears one); \`removeShapes\` / \`removeConnectors\` take ids. \`remove.diagrams\` deletes diagrams.
- Leave out \`x\`, \`y\`, \`w\`, \`h\`: shapes are sized to their text and arranged by the server. \`arrange\`: "new" (default) places only shapes without a position, "all" arranges every shape afresh (only when the human asks).
- \`seed\`: element ids to draw: a linked shape per element not on the diagram yet (shape id = element id) and a connector per pair of drawn shapes the model relates, relations lifted to the nearest drawn ancestor of each end.
- The reply lists \`diagrams: [{id, lints}]\` for each diagram created or updated: fix what the lints name.

Documents (read get_guide with topic "documents" first):
- \`documents\`: upserts by \`id\`; a new document needs \`name\`; \`{ name, markdown }\` creates one from Markdown. \`parent\` (null: top level) and \`order\` place it in the page tree. \`remove.documents\` deletes; child pages move up.
- A document is a list of blocks, each one top-level Markdown block (\`md\`) or an embed (\`embed: {item: {type, id}, view?, caption?}\`), with optional \`sources\` ([{type, id}]). Block ids come from get_document or get_context.
- \`markdown\` replaces the body (unchanged blocks keep their ids); \`setBlocks\` [{id, md? | embed?, sources?, expect?}] (expect: the md you read; when the block changed since, nothing is applied); \`insertBlocks\` [{after?: blockId | null, blocks: [{md? | embed?, sources?}]}]; \`removeBlocks\` [blockId | {id, expect}]; \`moveBlocks\` [{id, after}]; \`replaceText\` [{block, find, replace, occurrence?, expect?}]. Order: markdown, remove, set, replaceText, insert, move.
- \`replaceText\` is how you edit what the human selected: \`find\` is \`docSelection.markdown\`, \`occurrence\` its \`occurrence\`, \`expect\` its \`block\` (when the block changed since, nothing is applied). Not found, or found several times without \`occurrence\`: nothing is applied and the error shows the block as it reads now. Never retry with a guess; read it again.
- Links: \`[text](archweave:element/<id>)\`, also flow, diagram, relation, requirement, decision, \`doc/<id>\`. An embed written in \`markdown\` is a paragraph of its own: \`![caption](archweave:flow/<id>?view=steps)\`.

- For a live list use \`embed.item\` with \`type\` "requirements" or "decisions" and either ordered \`ids\` or \`filter\` with optional \`about\`, \`only\`, \`query\`, \`statuses\`.

Requirements:
- \`requirements\` upserts by id. New entries need a title. Use \`description\` for Markdown, \`status\` proposed (default) or accepted, \`about\` for element ids (empty for project-wide), \`decisions\` for linked decision ids. Edit links with addAbout/removeAbout and addDecisions/removeDecisions. Delete with \`remove.requirements\`. When deleting the last target, reassign the requirement, set \`about: []\` for the whole project or remove it in the same change set. Acceptance and decision changes are supported through MCP and the UI.

Decisions (the modeling guide says when to record one):
- \`decisions\`: upserts by \`id\`; a new decision needs \`title\` (the question or the decision, one line); its id is a slug of the title. \`status\`: open (default), assumed, decided, superseded, dropped. \`about\`: element ids (empty: the whole project); \`addAbout\` / \`removeAbout\` change single entries. \`context\` (Markdown: why it came up, the options) and \`outcome\` (Markdown: what was decided or assumed, and why).
- \`supersededBy\`: the decision that replaces this one; it sets the status to superseded. Any other status clears it, \`null\` clears it. \`remove.decisions\` deletes decisions. Removing an element takes it out of every \`about\`; a decision left about nothing moves to the nearest remaining parent (project-wide only from the top level).`,
      inputSchema: ChangeSet.extend({
        summary: z.string().min(1).max(200).describe('One line for the activity feed.'),
        dryRun: z.boolean().optional().describe('Validate and report what would change without applying it.'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ dryRun, ...input }) => {
      const changes = await prepareChanges(store.snapshot().model, input);
      if (dryRun) return ok({ dryRun: true, ...store.preview(changes, 'agent') });
      const { humanChanges, olderHumanChangesOmitted } = recentHumanChanges(store.journal({ since: session.agentCursor, actor: 'human' }));
      const result = { ...store.apply(changes, 'agent') } as ChangeResult & Record<string, unknown>;
      session.advanceAgentCursor(result.revision);
      const drawn = diagramReport(store.snapshot().model, result);
      if (drawn.length) result.diagrams = drawn;
      return ok(humanChanges.length ? { ...result, humanChangesSinceYouLastLooked: humanChanges, ...(olderHumanChangesOmitted ? { olderHumanChangesOmitted } : {}) } : result);
    },
  );

  server.registerTool(
    'check_code_links',
    {
      title: 'Check and repair code links',
      description: `Checks code refs against the repository and returns the stale ones with their owner (flow refs also name the 1-based \`step\`), plus built elements of kinds that should have code (app, service, component, module, data) without any code ref. Limit to one subtree with \`scopeId\`.

Refs with a line range are sealed when written: the server stores a \`digest\` of the linked lines (you never send it). A sealed ref is checked by its text:
- moved: the text is no longer at its lines but found verbatim elsewhere in the file (with its symbol inside); \`suggestion\` is the new {startLine, endLine}.
- changed: the text was edited. \`suggestion\`, when present, is where the symbol is now (same length); check it in the code.
Other reasons, for every ref: missing-file; line-out-of-range (startLine or endLine past the end of the file); symbol-not-found (the \`symbol\`, matched as an identifier, does not occur in the file outside quotes; for "A.b" the last segment is enough); symbol-outside-range (it occurs, but not within startLine..endLine, or on startLine when there is no endLine).

With \`repair: true\` it also changes the model, in one journaled change set: every moved ref (on elements, relations and flow steps) is re-anchored to its suggestion. It returns what it re-anchored and what still needs attention. Changed and other stale refs are never repaired automatically: look at the code, then fix the ref with apply_changes (a new line range without a digest is sealed afresh), or, when the ref is still right, re-send it without its digest in \`addCodeRefs\` (in \`updateSteps\` for flow steps) to re-seal it.`,
      inputSchema: {
        scopeId: Id.optional().describe('Only check this element and everything inside it, and relations and flow steps that touch them.'),
        repair: z.boolean().optional().describe('Re-anchor moved refs. Default false (read only).'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ scopeId, repair }) => {
      const model = store.snapshot().model;
      const v = new ModelView(model);
      if (scopeId && !v.byId.has(scopeId)) throw new Error(`Unknown element \`${scopeId}\`.${didYouMean(scopeId, v.byId.values())}`);
      const nameOf = (type: string, id: string) =>
        type === 'element' ? v.byId.get(id)?.name : type === 'relation' ? v.relationsById.get(id)?.label || id : v.flowsById.get(id)?.name;
      const inScope = scopeId ? new Set([scopeId, ...descendantsOf(scopeId, model.elements).map((e) => e.id)]) : undefined;
      const builtWithoutCode = model.elements
        .filter((e) => (!inScope || inScope.has(e.id)) && e.status === 'built' && !e.codeRefs.length && CODE_EXPECTED_KINDS.includes(e.kind))
        .map(compact);
      const named = <T extends { ownerType: string; ownerId: string }>(l: T) => ({ ...l, ownerName: nameOf(l.ownerType, l.ownerId) });
      if (repair) {
        const result = await repairCodeLinks(store, stale, { actor: 'agent', scopeId });
        return ok({
          revision: result.revision,
          ...(result.summary ? { summary: result.summary } : {}),
          repaired: result.repaired.map(named),
          stale: result.stale.map(named),
          builtWithoutCode,
        });
      }
      const links = await stale.checkRefs(ownedRefs(model, scopeId));
      const moved = links.filter((l) => l.reason === 'moved').length;
      return ok({
        stale: links.map(named),
        builtWithoutCode,
        ...(moved ? { hint: `${moved} moved: call again with repair: true to re-anchor them.` } : {}),
      });
    },
  );

  server.registerTool(
    'get_changes',
    {
      title: 'Activity journal',
      description: 'Returns journal entries (revision, time, actor, summary, ids created/updated/removed), oldest first. Without `since`, returns the last 20.',
      inputSchema: {
        since: z.number().int().min(0).optional().describe('Only entries after this revision.'),
        actor: z.enum(['human', 'agent']).optional().describe('Only entries by this actor.'),
      },
      annotations: readOnly,
    },
    async ({ since, actor }) => {
      const entries = store.journal({ since, actor });
      return ok({ revision: store.currentRevision, entries: since === undefined ? entries.slice(-20) : entries });
    },
  );

  server.registerTool(
    'focus_ui',
    {
      title: 'Show something to the human',
      description:
        'Asks the browser to navigate to and highlight these elements, optionally in a given view, scope or flow, or to open a diagram and highlight shapes and connectors on it, or to open a document and scroll to a block of it, or to open a requirement or decision in its view, with a short message shown to the human. Use it to point at what you are talking about. Returns whether a browser is connected to receive it.',
      inputSchema: {
        elementIds: z.array(Id).default([]).describe('Elements to highlight. May be empty when only navigating.'),
        perspective: ViewKey.optional().describe(`The view to open, by key: ${VIEW_KEY_LIST}. Omit to let the browser choose; with \`diagramId\` it is diagrams.`),
        scopeId: Id.nullable().optional().describe('Architecture Map scope to open; null for the top level. Omit to let the browser pick a scope that shows the elements.'),
        flowId: Id.optional().describe('Flow to open in Flows.'),
        diagramId: Id.optional().describe('Diagram to open in Diagrams.'),
        shapeIds: z.array(Id).optional().describe('Shapes and connectors of `diagramId` to highlight.'),
        docId: Id.optional().describe('Document to open in Documents.'),
        blockId: z.string().optional().describe('Block of `docId` to scroll to and highlight.'),
        requirementId: Id.optional().describe('Requirement to open in Requirements.'),
        decisionId: Id.optional().describe('Decision to open and select in Decisions.'),
        message: z.string().max(280).optional().describe('One short sentence shown to the human.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ elementIds, perspective, scopeId, flowId, diagramId, shapeIds, docId, blockId, decisionId, requirementId, message }) => {
      const v = view();
      const problems: string[] = [];
      for (const id of [...elementIds, ...(scopeId ? [scopeId] : [])]) {
        if (!v.byId.has(id)) problems.push(`unknown element \`${id}\`.${didYouMean(id, v.byId.values())}`);
      }
      if (flowId && !v.flowsById.has(flowId)) problems.push(`unknown flow \`${flowId}\`.${didYouMean(flowId, v.flowsById.values())}`);
      problems.push(...diagramFocusProblems(v.model.diagrams, diagramId, shapeIds, perspective));
      const focusDoc = docId ? v.model.documents.find((d) => d.id === docId) : undefined;
      if (docId && !focusDoc) problems.push(`unknown document \`${docId}\`.${didYouMean(docId, v.model.documents)}`);
      if (blockId && !docId) problems.push('`blockId` needs `docId`, the document it is in.');
      if (focusDoc && blockId && !focusDoc.blocks.some((b) => b.id === blockId)) problems.push(`document \`${docId}\`: unknown block \`${blockId}\`.`);
      if (requirementId && !v.requirementsById.has(requirementId)) {
        problems.push(`unknown requirement \`${requirementId}\`.${didYouMean(requirementId, v.model.requirements.map((r) => ({ id: r.id, name: r.title })))}`);
      }
      if (requirementId && (decisionId || docId || diagramId || flowId || (perspective && perspective !== 'requirements'))) {
        problems.push('Use requirementId on its own or with `perspective: "requirements"`.');
      }
      if (decisionId && !v.decisionsById.has(decisionId)) {
        problems.push(`unknown decision \`${decisionId}\`.${didYouMean(decisionId, v.model.decisions.map((d) => ({ id: d.id, name: d.title })))}`);
      }
      if (problems.length) throw new Error(problems.join('\n'));
      const request: FocusRequest = {
        elementIds,
        ...(perspective || diagramId ? { perspective: perspective ?? 'diagrams' } : {}),
        ...(scopeId !== undefined ? { scopeId } : {}),
        ...(flowId ? { flowId } : {}),
        ...(diagramId ? { diagramId } : {}),
        ...(shapeIds?.length ? { shapeIds } : {}),
        ...(docId ? { docId, perspective: 'docs' as const } : {}),
        ...(blockId ? { blockId } : {}),
        ...(requirementId ? { requirementId, perspective: 'requirements' as const } : {}),
        ...(decisionId ? { decisionId, perspective: 'decisions' as const } : {}),
        ...(message ? { message } : {}),
      };
      session.publish({ event: 'focus', data: request });
      const browsers = session.browserCount;
      return ok({
        delivered: browsers > 0,
        browsers,
        ...(browsers ? {} : { hint: `No browser is connected. Ask the human to open ${deps.uiUrl}.` }),
      });
    },
  );

  server.registerTool(
    'render_diagram',
    {
      title: 'Look at a diagram',
      description: `Renders a diagram as a PNG image, followed by its lints as text, so you can see what the human sees. Use it after drawing or changing a diagram when your client shows images. The image is at most ${MAX_IMAGE_EDGE} pixels on its long edge.`,
      inputSchema: {
        id: Id.describe('Diagram id.'),
        theme: z.enum(['light', 'dark']).optional().describe('Default light.'),
        scale: z.number().min(0.25).max(4).optional().describe('Pixels per diagram unit. Default 2, lowered to keep the image within the size limit.'),
      },
      annotations: readOnly,
    },
    async ({ id, theme, scale }) => {
      const { model } = store.snapshot();
      const diagram = model.diagrams.find((d) => d.id === id);
      if (!diagram) throw new Error(`Unknown diagram \`${id}\`.${didYouMean(id, model.diagrams)}`);
      const png = await renderDiagramPng(model, id, { theme, padding: IMAGE_PADDING, scale: imageScale(diagram, model, scale ?? 2) });
      const lints = diagramLints(diagram, model);
      return {
        content: [
          { type: 'image', data: Buffer.from(png!).toString('base64'), mimeType: 'image/png' },
          { type: 'text', text: JSON.stringify({ id, lints, ...(lints.length ? {} : { hint: 'No lints: nothing overlaps, no line runs through a shape, all text fits.' }) }) },
        ],
      };
    },
  );

  server.registerTool(
    'export',
    {
      title: 'Export documentation',
      description:
        'Returns the model as text: "markdown" is an architecture document (overview and per-scope Mermaid diagrams with element entries, data structures with field tables, flows as sequence diagrams); "mermaid" is just the diagrams; "json" is the raw model and layout. `scope` limits markdown and mermaid to one subtree. With `document`, returns that document as Markdown instead, embeds resolved to text (flows as Mermaid, data structures as field tables; drawn diagrams as image references to SVG files the browser export writes beside it), links to other documents as relative .md paths, and a "Sources" appendix.',
      inputSchema: {
        format: z.enum(EXPORT_FORMATS),
        scope: Id.optional().describe('Element id whose subtree to export.'),
        document: Id.optional().describe('A document id: export that document as Markdown (`format` is then ignored).'),
      },
      annotations: readOnly,
    },
    async ({ format, scope, document }) => {
      const { model, layout } = store.snapshot();
      if (document) {
        const doc = model.documents.find((d) => d.id === document);
        if (!doc) throw new Error(`Unknown document \`${document}\`.${didYouMean(document, model.documents)}`);
        return ok(pageMarkdown(model, doc).markdown);
      }
      if (scope && !model.elements.some((e) => e.id === scope)) throw new Error(`Unknown element \`${scope}\`.${didYouMean(scope, model.elements)}`);
      return ok(exportModel(model, layout, { format, scopeId: scope }).content);
    },
  );

  server.registerTool(
    'publish_documents',
    {
      title: 'Publish documents',
      description: `Writes the documents as resolved Markdown to \`${PUBLISHED_DIR}/\` in the data directory, to be committed with the repository and read in any Markdown viewer: \`<id>.md\` per page (embeds as Mermaid, tables and SVG files in \`assets/<page id>/\`, links to other pages as relative .md links, other \`archweave:\` links as plain text) and \`${TREE_FILE}\` with the page tree. Without \`document\`, publishes every page and replaces the folder, so deleted pages disappear; with \`document\`, writes that page and refreshes ${TREE_FILE}. Does not change the model. Returns the folder and the files written, relative to the data directory.`,
      inputSchema: { document: Id.optional().describe('Publish only this page.') },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ document }) => {
      const { model } = store.snapshot();
      if (document && !model.documents.some((d) => d.id === document)) throw new Error(`Unknown document \`${document}\`.${didYouMean(document, model.documents)}`);
      return ok(await publishPages(model, { dataDir: deps.dataDir, repoDir: repo.root, document }));
    },
  );

  return server;
}

/** The lints of every diagram a change created or updated. */
function diagramReport(model: Model, result: ChangeResult): { id: string; lints: ReturnType<typeof diagramLints> }[] {
  const ids = [...result.created.diagrams, ...result.updated.diagrams];
  return ids.flatMap((id) => {
    const diagram = model.diagrams.find((d) => d.id === id);
    return diagram ? [{ id, lints: diagramLints(diagram, model) }] : [];
  });
}

/** The largest scale up to `wanted` at which the rendered diagram stays within MAX_IMAGE_EDGE pixels. */
function imageScale(diagram: Diagram, model: Model, wanted: number): number {
  const bounds = buildScene(diagram, model, LIGHT_THEME).bounds;
  const edge = bounds ? Math.max(bounds.w, bounds.h) + 2 * IMAGE_PADDING + 2 : 0;
  return edge ? Math.min(wanted, Math.floor((MAX_IMAGE_EDGE / edge) * 100) / 100) : wanted;
}

function diagramFocusProblems(diagrams: Diagram[], diagramId: string | undefined, shapeIds: string[] | undefined, perspective: string | undefined): string[] {
  if (!diagramId) return shapeIds?.length ? ['`shapeIds` needs `diagramId`, the diagram they are on.'] : [];
  if (perspective && perspective !== 'diagrams') return [`\`diagramId\` opens Diagrams; leave out \`perspective\` or set it to "diagrams".`];
  const diagram = diagrams.find((d) => d.id === diagramId);
  if (!diagram) return [`unknown diagram \`${diagramId}\`.${didYouMean(diagramId, diagrams)}`];
  const items = [...diagram.shapes.map((s) => ({ id: s.id, name: s.text })), ...diagram.connectors.map((c) => ({ id: c.id, name: c.label }))];
  const known = new Set(items.map((i) => i.id));
  return (shapeIds ?? []).filter((id) => !known.has(id)).map((id) => `diagram \`${diagramId}\`: unknown shape or connector \`${id}\`.${didYouMean(id, items)}`);
}

/** What the browser draws in this view, as far as the agent needs it. */
function visibleIn(v: ModelView, ui: UiState, scopeId: string | undefined): Record<string, unknown> {
  if (ui.perspective === 'requirements') {
    return {
      ...(ui.requirementId ? { requirement: v.expandRequirement(ui.requirementId) ?? { id: ui.requirementId, missing: true } } : {}),
      ...(ui.requirementAbout ? { requirementFilter: v.ref(ui.requirementAbout) } : {}),
    };
  }
  if (ui.perspective === 'decisions') {
    return {
      ...(ui.decisionId ? { decision: v.expandDecision(ui.decisionId) ?? { id: ui.decisionId, missing: true } } : {}),
      ...(ui.decisionAbout ? { decisionFilter: v.ref(ui.decisionAbout) } : {}),
    };
  }
  if (ui.perspective === 'diagrams') {
    const diagram = ui.diagramId ? v.model.diagrams.find((d) => d.id === ui.diagramId) : undefined;
    if (diagram) return { diagram: diagramOutline(v.model, diagram) };
    return { ...(ui.diagramId ? { diagram: { id: ui.diagramId, missing: true } } : {}), diagrams: v.model.diagrams.map(diagramEntry) };
  }
  if (ui.perspective === 'data') {
    // As in the browser: the first selected data structure is in focus; without one the catalog shows.
    const focusId = ui.selectedElementIds.find((id) => v.byId.get(id)?.kind === 'data');
    return { dataView: focusId ? v.dataFocus(focusId) : v.dataCatalog() };
  }
  if (ui.perspective !== 'structure') return {};
  const projection = projectMap(v.model, scopeId);
  return {
    visible: projection.nodes.map((n) => ({
      ...compact(n.element),
      ...(n.role === 'neighbor' ? { neighbor: true } : {}),
      ...(n.childCount ? { childCount: n.childCount } : {}),
    })),
    visibleRelations: projection.edges.map((e) => ({
      from: e.from,
      to: e.to,
      count: e.relations.length,
      relationIds: e.relations.slice(0, THREAD_ID_CAP).map((r) => r.id),
    })),
  };
}

export const HUMAN_CHANGES_CAP = 20;

/** The human's most recent journal entries, and how many older ones were left out (absent when none were). */
export function recentHumanChanges(entries: JournalEntry[]): { humanChanges: JournalEntry[]; olderHumanChangesOmitted?: number } {
  const omitted = Math.max(0, entries.length - HUMAN_CHANGES_CAP);
  return { humanChanges: entries.slice(omitted), ...(omitted ? { olderHumanChangesOmitted: omitted } : {}) };
}

function timeAgo(iso: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (seconds < 90) return `${seconds} seconds`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours < 36 ? `${hours} hours` : `${Math.round(hours / 24)} days`;
}

function openNotes(model: Model) {
  return model.elements.flatMap((e) =>
    e.notes.filter((n) => !n.resolved).map((n) => ({ elementId: e.id, elementName: e.name, noteId: n.id, author: n.author, text: n.text, createdAt: n.createdAt })),
  );
}

export const OPEN_DECISIONS_CAP = 20;

/** Decisions waiting for the human (open or assumed), newest first, at most OPEN_DECISIONS_CAP. */
function openDecisions(v: ModelView): { openDecisions: Record<string, unknown>[]; olderOpenDecisionsOmitted?: number } {
  const waiting = v.model.decisions.filter((d) => NEEDS_ATTENTION.includes(d.status)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const omitted = Math.max(0, waiting.length - OPEN_DECISIONS_CAP);
  return { openDecisions: waiting.slice(0, OPEN_DECISIONS_CAP).map((d) => decisionListEntry(v, d)), ...(omitted ? { olderOpenDecisionsOmitted: omitted } : {}) };
}

/** A decision as list_decisions and get_context list it. */
function decisionListEntry(v: ModelView, d: Decision): Record<string, unknown> {
  return {
    ...decisionEntry(d),
    about: d.about.map((id) => ({ id, name: v.byId.get(id)?.name ?? id })),
    ...(d.context ? { context: d.context } : {}),
    ...(d.outcome ? { outcome: d.outcome } : {}),
    ...(d.supersededBy ? { supersededBy: d.supersededBy } : {}),
    author: d.author,
    ...(d.decidedAt ? { decidedAt: d.decidedAt } : {}),
  };
}

function flowDetail(v: ModelView, id: string): Record<string, unknown> | undefined {
  const flow = v.flowsById.get(id);
  if (!flow) return undefined;
  return {
    type: 'flow',
    id: flow.id,
    name: flow.name,
    ...(flow.summary ? { summary: flow.summary } : {}),
    steps: flow.steps.map((s, i) => ({
      step: i + 1,
      from: v.ref(s.from),
      to: v.ref(s.to),
      label: s.label,
      ...(s.description ? { description: s.description } : {}),
      ...(s.dataIds.length ? { data: s.dataIds.map((d) => v.ref(d)) } : {}),
      ...(s.codeRefs.length ? { codeRefs: s.codeRefs } : {}),
    })),
    ...(v.documentsMentioning('flow', id).length ? { documents: v.documentsMentioning('flow', id) } : {}),
  };
}
