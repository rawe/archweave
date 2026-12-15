# ArchWeave design

ArchWeave is one workspace with two doors. A developer walks in through the browser, a coding agent walks in through MCP, and both stand in front of the same architecture model of the repository they are working in.

This document is the contract for the implementation. `src/shared/model.ts` is the contract for the data.

## 1. The loop the product is built around

1. **Understand.** The agent reads the code and builds a model: elements, relations, schemas, flows, each linked to the files that implement it. Questions that come up on the way, and their answers, are kept as decisions.
2. **Explore.** The developer navigates the model, drills into components, opens the linked code, follows a schema to everything that touches it.
3. **Direct.** The developer selects something and talks to the agent ("explain this", "why does this call that", "split this in two"). The agent reads the selection through MCP. The developer may also edit the model directly or pin a note on an element; those edits are intent the agent can read.
4. **Change.** The agent changes code, then updates the model so it matches. Planned elements become built. Stale code links are repaired.

The same loop works starting from an empty model: the developer designs planned elements first, the agent implements them and marks them built.

Modeling stays human-directed. The agent never restructures the model on its own initiative; it reflects code, answers notes, and carries out requests.

## 2. Model

One graph. See `src/shared/model.ts` for the exact shapes.

- **Element**: anything with a name. Has a `kind`, a one-line `summary`, a markdown `description`, a `status` (`planned`, `built`, `deprecated`), `codeRefs`, `notes`, and an optional `parentId`. Containment gives zoom levels: system, then apps and services, then components, then modules.
- **Schemas are elements** of kind `schema` with `fields`, `format` and an `example`. A field can `ref` another schema. A schema may have a `parentId` (the element that owns or defines it).
- **Relation**: directed edge with a `kind`, a short `label`, and `schemaIds` naming the schemas that travel over it. Relations of kind `reads`, `writes`, `produces`, `consumes` from an element to a schema say who touches it. `references` links schema to schema.
- **Flow**: a named scenario, an ordered list of steps `from → to` with a label and optional schema and code references.
- **CodeRef**: repo-relative `path`, optional `symbol`, optional line range, optional `note`, and the server's `digest` seal (see Stale link detection).
- **Note**: text pinned to an element by the human or the agent, resolvable: a task or remark for the other side, gone from view once handled. Human notes are the lightweight way to hand work to the agent. A question whose answer should be remembered is a decision.
- **Requirement** describes what must hold. It has a stable id, title, optional Markdown description, status, author and creation and update times. `about` names any number of elements. An empty list means the whole project. `decisions` links to choices the requirement motivated. A proposal is under consideration. Acceptance makes the requirement binding and says nothing about implementation.
- **Decision**: a question and how it was settled, recorded at the elements it is `about` (any kind, also schemas; none for the whole project), so the same question does not come back. A one-line `title`, a `status`, Markdown `context` (why it came up, the options) and `outcome` (what was decided or assumed, and why), `supersededBy` (the decision that replaced it), and `author`, `createdAt` and `decidedAt`, which the server sets. Statuses, with the words and meanings the interface, the guide and exports share (`shared/decisions.ts`): `open` needs a decision; `assumed` was assumed to keep going and waits for confirmation; `decided` is settled and binding; `superseded` was replaced by a later decision; `dropped` is no longer relevant, or the assumption was rejected. Open and assumed together are what **needs attention**, the one word the interface uses for them everywhere; superseded and dropped are history.
- **Diagram**: a drawing beside the graph, made by the human or the agent to explain one idea: `shapes` (box, pill, cylinder, diamond, actor, note, text, group) and `connectors` between them, styled from a small vocabulary (outline, tone, fill, text size; line, ends, route, sides), with a reading `direction` (down or right). Shape positions and sizes are part of the content. A shape may `link` to an element, flow or diagram; a linked shape without text shows the item's live name. A connector is a drawn line, never a relation: a diagram points at the model and never adds to it. Removing a linked item keeps its shapes, unlinked, with the name they showed.
- **Document**: a page of prose beside the model, written by the human or the agent: `name`, `summary`, an optional `parent` and `order` in the page tree, and `blocks`. A document points at model items by type and id and never copies them (see Documents).

Ids are readable slugs generated from names and never change on rename.

### Documents

- **Blocks.** A `DocBlock` has an `id`, either `md` (exactly one top-level Markdown node: a paragraph, a heading, a whole list, a quote, a code block, a table, a divider) or `embed`, and optional `sources`. Block ids are short and random (`b-k3f9x2`), unique in their document, and never change; patches address blocks by them. A text block that a change leaves holding several Markdown nodes is split (marked's lexer): the first part keeps the id and the sources.
- **References** (`DocRef`) are `{type, id}` with type `element`, `relation`, `flow`, `diagram`, `requirement`, `decision` or `doc`. In text they are Markdown links with an `archweave:` URI, the id URI-encoded: `[the order service](archweave:element/order-service)`, `archweave:doc/<id>` for a page, `archweave:doc/<id>#<block>` for one of its blocks (only page links carry a block).
- **Embeds** (`DocEmbed`): `{item, view?, caption?}`, an item shown live through one of its views (`shared/docs/embeds.ts`): diagram `image`; flow `sequence`, `steps`; relation `card`; requirement `card` (title, status, description); decision `card` (title, status, outcome); schema `fields`, `example`, `card`, `decisions`; other element `card`, `children`, `relations`, `decisions`. An element's `decisions` view is a live list of the decisions about it and everything inside it that still apply (decided, then assumed, then open; superseded and dropped left out), each with its status and the elements it is about. Without `view`, or with one that no longer fits the item, the first applies. A page cannot be embedded. As Markdown an embed is an image line in a paragraph of its own, `![caption](archweave:flow/checkout?view=steps)`; splitting turns that paragraph back into an embed block, so a whole body round-trips as text.
- **Sources**: the model items a block was written from.
- **Page tree.** Siblings sort by `order` ascending, pages without one after them by name; a page whose `parent` is missing counts as top level. Moving a page (`movePage`) gives it the midpoint of its new neighbours' orders (at the start, the first one's order minus 1), so a move usually rewrites one page; siblings are numbered afresh only where needed: unordered ones up to the moved page, or all ordered ones when the gap falls under 1/1024. A move onto the page itself or into its own subtree is refused.
- **Integrity.** Block ids are unique per document, a block holds `md` or `embed` (not both, not neither), `parent` exists and closes no cycle. Links, embeds and sources may outlive their targets (the text is the human's): a missing target shows as "This flow no longer exists" and `get_document` reports it as a lint. Removing a document moves its child pages to the nearest parent that stays.
- **Mentions.** Inline links, embeds and sources all count (`mentions`, built once per documents array, with the blocks that mention each item; a page's links to itself left out). They feed "Linked from", the element inspector's Documents section and the `documents` of `get_element`.

### Persistence

Everything lives in the data directory (`ARCHWEAVE_DATA_DIR`, default `<repo>/.archweave`):

```
.archweave/
  model.json      elements, relations, flows, requirements, decisions. Stable ordering (sorted by id), 2-space JSON, trailing newline.
  layout.json     positions on the Architecture Map, one canvas per scope (`map:<scope id>`, `map:root`). Same formatting rules.
  diagrams/
    <id>.json     one file per diagram, with its shapes and connectors in drawing order. Same formatting rules.
  docs/
    <id>.json     one file per document, with its blocks in reading order. Same formatting rules.
  published/      written only by publishing (see Export), never read back; meant to be committed.
    _index.md     the page tree as a nested list of links
    <id>.md       one resolved Markdown file per page
    assets/<page id>/<diagram id>.svg
  .gitignore      contains "state/"
  state/          not tracked
    journal.jsonl activity journal, capped at 500 entries
```

Arrays are written sorted by id and default-valued fields are omitted, so Git diffs are small and meaningful. Writes are atomic (temp file plus rename) and debounced (about 150 ms). The server watches these files (a diagram or document file added, changed or deleted counts too; an item file's name is its id); when they change on disk for a reason other than its own write (git checkout, manual edit), it reloads, bumps the revision and broadcasts. `published/` is not watched.

The server reads only the current format and migrates nothing. A data directory from before the vocabulary change (a backwards compatibility break) is converted once, by hand and before the new version starts, with the temporary script `scripts/migrate-data-dir.ts` (`npm run migrate -- <data dir> [--dry-run]`). It is the only code that knows the former keys and will be removed in a future version.

## 3. Server

A single Node process serves the UI, the REST API, the event stream and the MCP endpoint on one port (`PORT`, default `4317`). Environment:

| Variable | Default | Meaning |
| --- | --- | --- |
| `ARCHWEAVE_REPO_DIR` | current directory | The repository being modeled. Read-only use. |
| `ARCHWEAVE_DATA_DIR` | `<repo>/.archweave` | Model storage. |
| `ARCHWEAVE_HOST_REPO_PATH` | unset | Absolute path of the repo on the host, used to build "open in editor" links when running in Docker. |
| `PORT` / `HOST` | `4317` / `127.0.0.1` | Listen address. Docker image sets `HOST=0.0.0.0`. |

### Store

One in-memory store owns the model, layout, revision counter, journal and undo stack. Every mutation is a `ChangeSet` applied through one function:

`apply(changeSet, actor) → ChangeResult`

Rules:
- Validation is all-or-nothing. On error nothing is applied and the error names the offending entry.
- Upsert semantics as documented on `ElementPatch`. Missing ids are generated with `slugify` + `uniqueId`.
- Referential integrity: `parentId`, relation endpoints, `schemaIds`, field `ref`, flow step endpoints must exist after the change set is applied (so one change set can create an element and relate to it), and `schemaIds` and field `ref`s must name elements of kind `schema`. No containment cycles. A `schemaIds` entry or field `ref` written in the change set that does not name a schema is an error with a did-you-mean hint. Stored references broken by the change set (a removed element, an element that is no longer of kind `schema`) are cleaned up with a warning.
- Removing an element removes descendants, attached relations, flow steps that touch them, and their layout entries.
- Elements created by the human default to `status: planned` unless given; elements created by the agent default to `built` when they carry at least one code ref or are of a kind that never has code (actor, external, system), otherwise `planned`.
- `expectedRevision` (optional) names the revision the change set was built from. When the model is at another revision nothing is applied: REST answers 409, MCP returns a tool error, both saying the model changed and to read it again. Layout-only change sets ignore it.
- After applying, the result passes the same graph integrity check the store runs on load (duplicate ids, missing references, schema references to elements that are not schemas, containment cycles); a change set that fails it is a validation error naming the problem, so no change set can persist a model that will not load.
- Code ref paths are stored repo-relative: an absolute path inside the repository is made relative; an absolute path outside it, or one escaping it with `..`, is a validation error.
- A change set that only contains `layout` does not create a journal entry or an undo step and does not bump the model revision visibly to the agent (it still broadcasts to browsers).
- Undo: the store keeps the last 50 model snapshots. `undo()` restores the previous one and journals it.
- Diagrams change through `diagrams` patches (see `DiagramPatch`), applied by the same function the browser uses for its optimistic update (`shared/diagram/patch.ts`). Upserts by id; full `shapes`/`connectors` lists replace the stored ones, `setShapes`/`setConnectors` change single entries, `removeShapes`/`removeConnectors` remove them (with the connectors attached; a removed group's content moves out). Errors name the diagram and the entry. A new shape without `w`/`h` is sized to its text; shapes never move unless a position is sent. Diagram files read from disk are repaired instead of refused: a damaged entry is dropped or unlinked and the repair logged.
- Arrangement runs before the store, in `server/arrange.ts`, for `POST /api/changes` and `apply_changes` alike: `seed` is expanded into linked shapes for the given elements and connectors for the relations among them, lifted to the nearest drawn ancestor as the Architecture Map lifts them (a new seeded diagram without `direction` is tried both ways and keeps the better), and shapes are placed (`arrange: "new"`, the default, places only new shapes without a position, around the rest; `"all"` lays out every shape afresh with ELK's layered algorithm: several ELK settings are tried, routed as the renderer routes, and the layout with the fewest line problems, shortest lines, fewest bends and crossings and smallest size is kept). The result is written into the change set as plain positions, so the store, the journal and undo see an ordinary change.
- Documents change through `documents` patches (see `DocumentPatch`), applied by the same function the browser uses (`shared/docs/pages.ts`). Upserts by id; a new document needs `name`, and `{ name, markdown }` creates one from Markdown. Order inside one patch: `markdown` (replaces the body; a block whose Markdown is unchanged keeps its id and sources), `removeBlocks`, `setBlocks`, `replaceText`, `insertBlocks` (`after: null` at the start, omitted at the end), `moveBlocks`. `parent: null` and `order: null` clear. Any error rejects the change set, naming the document and the block; an unknown block id lists the ids there are.
- `expect` guards a write with the block as the writer read it: on `setBlocks` and `replaceText` compared with the block's Markdown (empty for an embed), on `removeBlocks` (entries are an id or `{ id, expect }`) with its Markdown, for an embed its embed line. A mismatch rejects the change set and the error quotes the block as it reads now.
- `replaceText` (`{ block, find, replace, occurrence? }`) replaces one match of `find` in a text block's Markdown. Rejected, quoting the block, when `find` does not occur, occurs several times without `occurrence` (1-based; the error gives the count), or occurs fewer times than `occurrence`; on an embed block it is refused in favour of `setBlocks`. Nothing is applied to a near match.
- Document files read from disk are repaired instead of refused, like diagrams: an invalid file is skipped, a repeated block id renamed, a block with text and an embed keeps the embed, one with neither gets empty text, a missing or cyclic `parent` is dropped; each repair is logged.
- Requirements change through `requirements` patches (`shared/requirements.ts`). Creation needs a title and defaults to `proposed`. Both actors may set either status. Change element and decision links by replacing the arrays or using `addAbout`, `removeAbout`, `addDecisions` and `removeDecisions`. Deleted links are pruned. Deleting the last target requires reassigning the requirement, explicitly setting `about: []` or removing the requirement in the same change.
- Decisions change through `decisions` patches (see `DecisionPatch`), applied by the same function the browser uses (`shared/decisions.ts`). Upserts by id; a new decision needs `title` and gets a slug id from it, the actor as `author` and the time as `createdAt`; the status defaults to `open` for everybody. Order inside one patch: `about` (the full list) replaces, then `removeAbout`, then `addAbout`; duplicates are dropped, the order kept. Every `about` id must name an element after the change set, or the error names the decision with a did-you-mean hint. `supersededBy` must name another decision and closes no cycle; setting it makes the status `superseded`, and a patch that sets another status with it is refused; any status other than `superseded` clears it, `null` clears it. `decidedAt` is set whenever the status becomes `decided`, dropped when it becomes `open` or `assumed`, kept otherwise. Removing an element (and its descendants) takes it out of every decision's `about` with a warning; the decision stays. A decision that loses every element it was about moves to the nearest remaining parent of each, so it stays local; only one about top-level elements becomes project-wide (empty `about`). Removing a decision clears `supersededBy` where it pointed at it; the status stays.
- Journal coalescing: a change that only updates one element, relation, flow, requirement or decision (nothing created or removed) and has no `summary` gets a generated one naming what changed ("Edited Order: summary, fields"). It is merged into the previous journal entry when that entry is the same kind of edit of the same item by the same actor, less than 60 s old, with nothing journaled in between (an undo or a disk reload ends it). The merged entry takes the new `revision` and `at`, keeps the first edit's revision in `firstRevision`, so `since` queries inside the range still return it, and its summary covers everything changed since the first edit. Undo steps stay one per change, except for page edits.
- Page edits: the page editor sends typing as small patches, one per pause of 400 ms (see 5.9). An update of one document without `summary` merges into the open journal entry as above and also into its undo step, so Undo takes back what the entry names. Entry and undo step close together `COALESCE_MS` (60 s) after the first patch, so one Undo never takes back more than about a minute of writing.

### REST API

All JSON. Errors are `{ "error": string, "details"?: unknown }` with a 4xx or 5xx status.

| Method and path | Purpose |
| --- | --- |
| `GET /api/health` | `{ status: 'ok', version, revision }`. Liveness for the Docker `HEALTHCHECK`; works without the web UI built. |
| `GET /api/snapshot` | `Snapshot` |
| `POST /api/changes` | Body `ChangeSet`. Applied as actor `human`. Returns `ChangeResult`, or 409 when `expectedRevision` is given and the model is at another revision. |
| `POST /api/undo` | Undo the last model change. Returns `{ revision }` or 409 when nothing to undo. |
| `GET /api/journal?since=<revision>` | `JournalEntry[]`, newest last. |
| `GET /api/session` | `{ ui: UiState, agent: AgentPresence, repo: { name, hostPath? } }` |
| `PUT /api/session/ui` | Body `UiState`. The browser reports what the human sees and has selected. |
| `GET /api/events` | Server-sent events, see below. |
| `GET /api/code/file?path=` | `{ path, exists, content?, lineCount?, language?, truncated? }`. Text files up to 1 MB. |
| `GET /api/code/files?q=&limit=` | Repo file paths matching a fuzzy query, for the code link picker. Uses `git ls-files` when the repo is a Git checkout, otherwise a walk that skips `node_modules`, `.git`, `dist`, `build` and dot-directories. |
| `GET /api/code/stale` | `StaleLink[]` |
| `POST /api/code/repair` | Body `{ scopeId? }`. Re-anchors every code link whose text moved within its file. Returns `{ revision, summary?, repaired, stale }`. |
| `GET /api/export?format=markdown\|json\|mermaid&scope=<id>&views=map,requirements,decisions,schemas,flows,diagrams&code=true\|false` | Download. `views` takes view keys; an unknown key is a 400. |
| `POST /api/publish` | Body (optional) `{ document? }`. Publishes every page, or that one, to `published/` (see Export). Returns `{ folder, pages, files }`: the folder relative to the repository (absolute when the data directory lies outside it), the page count and the files written relative to the data directory. 400 for an unknown document or when `published` is not a folder ArchWeave made. |
| `GET /api/diagrams/:id/image?format=svg\|png&theme=light\|dark&scale=1..4&background=canvas\|white\|transparent&download=1` | A diagram as a picture, rendered on the server with the same scene code as the browser. |

Server-sent events (`event:` name, JSON `data:`):
- `snapshot`: `{ snapshot: Snapshot, entry?: JournalEntry }` after every applied change, undo or disk reload. Also sent once on connect.
- `agent`: `AgentPresence` when it changes.
- `focus`: `FocusRequest` when the agent asks to show something.
- A comment line every 25 s as keep-alive.

Documents travel in the whole-model `snapshot` event, so every typing batch of an open page sends the whole model to every browser. Measured on 2026-12-06 with the demo model (114 KB snapshot without pages): a page of 200 blocks makes the snapshot 180 KB, one of 1000 blocks 512 KB; the server round trip is 2.4 ms and 4.0 ms per patch; in the browser the 512 KB snapshot parses in 0.7 ms, and typing plus ten remote patches on the 1000-block page produced no long task (over 50 ms). So there is no separate document event; revisit when pages or models grow well beyond that.

Repository access is read-only and confined to `ARCHWEAVE_REPO_DIR`: resolve the real path and reject anything outside it, reject paths inside `.git`.

### Stale link detection

Every code ref is checked against the repository: `missing-file` when the path does not exist, `line-out-of-range` when `endLine` or `startLine` exceeds the file's line count, `symbol-not-found` when `symbol` is given and does not occur as an identifier (whole word, not in quotes) in the file, `symbol-outside-range` when it occurs but not within `startLine..endLine`. Computed on demand with a cache keyed by file mtime and size.

**Seals.** When a ref with a line range is written through the store (create or change, by anyone) and the file is a readable text file, the server stores `digest`: SHA-256 over the linked lines, each trimmed of whitespace at both ends, joined by `\n`, first 12 base64url characters. A written ref that carries a digest is a claim that this is still the same code:
- same location and digest as the stored ref: kept as is, without reading the file (resending a list as read never accepts drift);
- a digest at another location, or with no stored counterpart: the server reads the file; when the text at that range has this digest, the ref is stored with it (a verified move); otherwise the change set is rejected ("the code at … is not the text this link was sealed to; send the ref without digest to seal it to the current text");
- no digest: sealed afresh against the current file, an explicit statement by the writer that the range is right. A ref re-sent without digest in `addCodeRefs` (on elements, relations, and flow steps through `updateSteps`) is how an agent accepts edited code as still right, and how a ref without a seal gets one.

A ref that is already stale when written comes back as a warning in the `ChangeResult`. Binary files (a NUL byte in the first 8000 bytes, as the code file endpoint decides), files over 1 MB and directories are checked for existence only and never sealed.

**Checking a sealed ref** compares text. If the linked lines still match the seal, the checks above apply. Otherwise:
- `moved`: a window of the same length with the same seal exists elsewhere in the file (nearest to the old start first; with a `symbol`, the window must contain it). `suggestion` is the new `{startLine, endLine}`.
- `changed`: the text was edited. With a `symbol` that no longer occurs, the reason is `symbol-not-found`. With a symbol that still occurs in the old range there is no suggestion; elsewhere, `suggestion` keeps the old length and starts at the symbol's only declaration-like occurrence (`function x`, `class x`, `def x`, `const x`, …) or its only occurrence, else none. Without a symbol, a range past the end of the file is `line-out-of-range`.

Refs without a seal (no line range, unreadable or binary file, or not written since sealing existed) keep the plain checks.

**Repair** (`check_code_links` with `repair: true` as the agent, `POST /api/code/repair` with optional body `{ scopeId }` as the human) applies every `moved` suggestion across elements, relations and flow steps in one journaled change set ("Re-anchored 11 code links in src/server/routes.ts"), with `expectedRevision` set. Each moved ref keeps its digest, so the store verifies the text at every destination when it applies the change set. When the model or a file changed since the check, repair checks once more; what it still cannot apply is reported, not written. It returns `{ revision, summary?, repaired, stale }`, where `stale` is what still needs attention. `changed` refs are never repaired automatically. Plain reads never write.

### Export

- **markdown**: an architecture document. Title and description; per scope a section with a Mermaid flowchart of that level and a short entry for each element (summary, description, code links, notes that are open); a schemas section with a field table per schema and "used by"; a flows section with a Mermaid sequence diagram per flow; a list of the drawn diagrams by name and summary (without a `scope`); a requirements section with statuses, scope, descriptions and related decisions; a decisions section, the decision log oldest first (with a `scope`, the decisions about something in the subtree; without, all of them, also those about the whole project). `scope` limits the document to one subtree.
- **Decision log** (`decisionsMarkdown` in `shared/decisions.ts`, used by the markdown export and the Decisions view's export): in the style of architecture decision records, a title ("Decisions"), then per decision its title as a heading, a line `**Status:** Decided · 2026-12-08 · **About:** Checkout, Order service` (the date `decidedAt`, else `createdAt`), `Context` and the outcome under `Decision` (`Assumption` for an assumed one), each left out when empty, and `Superseded by: <title>`.
- **mermaid**: just the diagrams.
- **json**: `{ model, layout }`.
- **A page as Markdown** (`shared/docs/pageExport.ts`, the one place a page is resolved for readers outside ArchWeave; `export` with `document`, the page menu's Export Markdown, and publishing): the name as title, the summary in italics, text blocks as written, embeds through `embedMarkdown` (a drawn diagram as an SVG file, a flow as a Mermaid sequence diagram or numbered steps, a schema as a field table or an example fence, elements and relations as short cards or tables; a non-diagram embed under its item's name in bold, its caption in italics), and a "Sources" appendix naming every block source. Links are found with marked's lexer, so link-shaped text in code spans and code blocks stays as written. A page link becomes `<id>.md`, with `#<block>` while that block exists (only `#<block>` within the page itself); a link to a missing page and every model link become their text. A block some page links to gets `<a id="<block>"></a>` on a line of its own before it; other blocks get none. Export Markdown names diagram files `assets/<diagram id>.svg` and draws them with the shared renderer without embedded fonts.
- **Publish** (`server/publish.ts`; `POST /api/publish`, `publish_documents`, the page menu): every page as a Markdown file in `<dataDir>/published/`, readable in any Markdown viewer and meant to be committed. Flat, named by the stable id: `<id>.md` as above, its diagrams in `assets/<page id>/<diagram id>.svg` (the server's renderer, light, on white, with the font embedded), and `_index.md` (a name no page id can take, on any file system), the model name and the page tree as a nested list of links with summaries in page order. Every file starts with an HTML comment saying it is generated and not to be edited. Publishing all builds every file in memory, writes them into `published.new/` beside `published/` and swaps it in (the old folder goes to `published.old/` and is removed), so deleted pages disappear and a failure leaves the old folder; it first removes both names, left over by an interrupted publish, and a `published/` missing beside a `published.old/` is simply written anew. Publishing one page writes it, replaces its `assets/<page id>/` and refreshes `_index.md`, leaving the rest. Publishing refuses before changing anything when `published` (and, for one page, `published/assets` or its `assets/<page id>`) is a file or a symlink: "… is not a folder ArchWeave made; move it away and publish again". The output depends on the model alone (no dates, stable order), so publishing twice gives identical files. Publishing changes nothing in the model: no revision, journal entry or undo step.

Image export (PNG, SVG) of the Architecture Map, Schemas and Flows canvases happens in the browser; drawn diagrams are rendered by the image route.

## 4. MCP

Streamable HTTP at `/mcp` on the same port, stateless JSON responses are fine. Validate the `Host` header against localhost names and the configured host to block DNS rebinding. Any MCP request marks the agent as present (`lastSeenAt`, `clientName` from `initialize`); presence expires to `connected: false` after 60 s without requests.

The server `instructions` are a short router: what ArchWeave is, that a whole job the human asks for starts by reading its playbook with `get_guide` (the playbook names, generated from `playbooks/`), that `get_guide` must be read before the first change to the model (topic `modeling`), before drawing or changing a diagram (topic `diagrams`), and before writing or editing a document (topic `documents`), and which tool to call when. Clients keep only the start of the instructions (Claude Code the first 4096 characters, Codex advises a self-contained first 512), so they stay under 4096 characters with what ArchWeave is, the playbook names and the guide topics in the first 512, and the playbooks and guides (section 4.2) stay behind `get_guide`. The instructions recommend proposing uncertain requirements and recording assumptions. A user can delegate acceptance and decisions directly.

### 4.1 Tools

Keep the surface small. Tool results are compact JSON text. Every tool that returns elements uses the same compact form unless asked for detail.

| Tool | Input | Returns |
| --- | --- | --- |
| `get_guide` | `topic?`: a playbook name, or `modeling` (default), `diagrams` or `documents` | The playbook or guide for that topic. The description lists the playbooks first, one line each from their `description`, then the guides. |
| `get_context` | none | What the human is doing now: `ui` state with the selected elements and relations expanded in full (including code refs, notes, children, relations in and out), the breadcrumb of the current scope, what the view shows, named by its key in `view` (`map`, the Architecture Map: the scope's nodes and threads; `schemas`, Schemas, in `schemaView`: the catalog as counts per owner, or the focused schema with its fields, the schemas it references and that reference it, and its users by verb; `diagrams`: the open diagram's outline, or the list of diagrams, and the selected shapes and connectors in full, a linked shape with its element; `docs`, Documents: `document`, the open page's id, name, summary, block count and heading outline, or the list of documents, and `docSelection`: `blockId`, `block` (the stored Markdown), `text` (as seen), `markdown` (the selection as written in the block), `occurrence` and `matches`, 80 characters `before` and `after`, an `edit` hint with the `replaceText` to send, and the block's `sources`; `caret: true` without a selection; instead of the hint a `hint` to read again when the stored block does not hold the selection or differs from what the browser shows), open notes across the model, `openDecisions` (open and assumed decisions across the model, newest first, at most 20, compact; `olderOpenDecisionsOmitted` counts the rest; in Requirements also `requirement` and `requirementFilter`, in Decisions also `decision`, the selected one in full, and `decisionFilter`, the element the list is filtered to), journal entries by the human since the agent's last `get_context` or `apply_changes` (the 20 most recent; `olderHumanChangesOmitted` counts the rest), and stale link count. This is the first call for any request that says "this", "here", "the selected". |
| `get_model` | `scopeId?`, `depth?` (default 2), `kinds?`, `includeSchemas?` | Outline of the model: nested elements as `{id, kind, name, summary, status, childCount, schemaCount, children}` (`schemaCount`: only the schemas the element owns directly; schemas themselves only with `includeSchemas`) plus relations among them, flows by name, diagrams as `{id, name, summary, shapes}`, documents as `{id, name, summary, parent, blocks}`, counts (`counts.requirements` and `counts.decisions` per status). On an empty model a `hint` names the playbooks that start one (`document-codebase`, `design-from-scratch`). |
| `get_element` | `id`, `type?` | Use `type` to disambiguate requirement or decision ids. A requirement includes its elements, decisions and documents. Decisions list linked requirements. Elements include applicable requirements from the element, ancestors and project, and a count of additional requirements inside. One element in full: fields, code refs, notes, parent chain, children, relations in and out with the other end's name, flows it takes part in, `schemas` it touches (a relation and a flow step return theirs as `schemas` too), diagrams that show it, documents that mention it (with block ids), `decisions`: those about it or about one of its ancestors, which bind everything inside, then the project-wide ones (empty `about`), as `{id, title, status, on?, projectWide?}` (`on`: the ancestor, when inherited), and `decisionsInside`, how many more are about elements inside it. Works for relation and flow ids too (with their documents); a document id returns what `get_document` returns. A decision id returns the decision in full: `about` with names and kinds, `supersededBy` and `supersedes` with titles, the documents that mention it. A diagram id returns its outline: shapes nested in their groups with `label`, `link` (with the element's kind and status), the style set on them and `at: [x, y, w, h]`, connectors with their set properties, `direction`, counts and lints. |
| `get_document` | `id?` | One document: `id, name, summary, parent, children`, `blocks` as `{id, md \| embed, sources}`, `markdown` (the whole body, embeds as embed lines), `linkedFrom` (pages linking here, with block ids), `lints` (links, embeds and sources whose target is gone). Without `id`, the list of documents. |
| `search` | `query`, `kinds?`, `limit?` | Elements whose name, summary, description, tags, field names or code paths match, and (without `kinds`) diagrams whose name, summary or shape texts match, documents whose name, id, summary or text match, requirements whose id, title or description match and decisions whose title, id, context or outcome match. |
| `list_requirements` | `about?`, `includeInside?` (default true), `status?`, `query?` | Requirements with element and decision links, most recently edited first. Counts precede the status filter. Scope works like `list_decisions`. All search words must match across id, title, description and element names. |
| `list_decisions` | `about?`, `includeInside?` (default true), `status?`, `query?` | `{ decisions: [{id, title, status, about: [{id, name}], context?, outcome?, supersededBy?, author, decidedAt?}], counts }`, newest first. Without `about` every decision; with it those about the element and, unless `includeInside` is false, about elements inside it. All search words must match across id, title, context, outcome and element names. `counts` per status, before the `status` filter. |
| `find_by_code` | `paths: string[]` | Elements, relations and flow steps whose code refs touch those files or directories, each ref with its current `check` (`ok`, `moved` with `suggestion`, `changed`, or another stale reason) and a count per check. Call this after changing code to find what to update and what needs re-anchoring. |
| `apply_changes` | `ChangeSet` (as in `model.ts`) | `ChangeResult`, plus `diagrams: [{id, lints}]` for every diagram created or updated. Applied as actor `agent` after arrangement (see Store). `summary` is required here. A stale `expectedRevision` is a tool error. |
| `check_code_links` | `scopeId?`, `repair?` | Stale links (flow refs with their `step`), plus built elements of kinds that should have code (app, service, component, module, schema) without any code ref. With `repair: true`: re-anchors moved links in one change set and returns what it changed and what still needs attention. |
| `get_changes` | `since?` (revision), `actor?` | Journal entries. |
| `focus_ui` | `elementIds`, `view?`, `scopeId?`, `flowId?`, `diagramId?`, `shapeIds?`, `docId?`, `blockId?`, `requirementId?`, `decisionId?`, `message?` | Asks the browser to show and highlight these elements, or to open a diagram and highlight shapes and connectors on it, or to open a document and scroll to and highlight a block of it, or to open Requirements or Decisions with a record selected. Unknown ids are a tool error. Returns whether a browser is connected. |
| `render_diagram` | `id`, `theme?`, `scale?` | An MCP image block (PNG, at most 1568 pixels on the long edge) followed by a text block with the diagram's lints. |
| `export` | `format`, `scope?`, `document?` | The export text; with `document`, that page as Markdown (see Export). |
| `publish_documents` | `document?` | Writes every page (or that one) to `published/` in the data directory (see Export, Publish); returns `{ folder, pages, files }`. Does not change the model. |

**Lints** (`shared/diagram/lints.ts`) tell an agent that cannot see the picture what a reviewer would notice, one actionable sentence each: shapes that overlap (other than a group and its content), a shape sticking out of its group, a line running through or along a shape that is not one of its ends, two lines from different shapes running on top of each other, a label covering a shape, another label or another line (all routed and placed as the renderer does it; lines of one fan may share a trunk), text that does not fit its shape, two connectors between the same shapes in the same direction with the same label, a shape with neither text nor link, and more than 40 shapes.

Errors come back as tool errors with a message the agent can act on ("relation `a-calls-b`: unknown element `b`. Did you mean `billing`?").

### 4.2 Playbooks and guides (text shipped to agents)

**Playbooks** are procedures for a whole job: document an existing codebase, design a new system, build what is planned, plan and build a feature. Each is a Markdown file in `playbooks/` at the repository root, the single source of truth, with flat frontmatter (`name`, equal to the file name; `title`; `prompt`, the sentence a human says to start the job; `description`, when it applies) and the procedure as body. `src/shared/playbooks.ts` parses them; the server loads them once at start (`src/server/playbooks.ts`, from `dist/server/assets/playbooks` beside the bundle or `playbooks/` when running from source) and fails loudly on a missing directory or a file that does not parse. Nothing about a playbook is repeated in code. They reach an agent four ways, because clients differ in what they surface:

- the `get_guide` tool, which works in every client: each playbook is a topic, listed first in the tool description;
- the instructions router, whose first 512 characters name every playbook;
- one MCP prompt per playbook (name, title, description, an optional `details` argument), which Claude Code, Gemini CLI and opencode offer as slash commands: one user message with the playbook's `prompt` sentence, the details and the body;
- the `hint` of `get_model` on an empty model, naming the two ways to start.

The browser imports the same files at build time for the prompts it suggests (empty state, help). The plugin in `plugins/archweave` only installs ArchWeave into a repository; procedures are never copied into it, everything about working with ArchWeave comes from the server over MCP. Tests keep the texts honest: every backticked tool name in a playbook, guide or the instructions is a registered tool, and every topic they mention exists.

**Guides** are references for one kind of work. `src/server/guide.ts` holds the instructions router and three guides, returned by `get_guide`. The `documents` guide covers the block list (text blocks, embeds and their views, sources), links, the patch operations with `expect`, editing what the human selected with `replaceText` (with a worked `docSelection` example), creating a page from Markdown, publishing (what `publish_documents` writes and where), and style. The `diagrams` guide covers what a diagram is and is not (a drawing; links show live names; connectors are never relations; promoting a drawn box), the workflow (`get_context`, `get_element`, one `apply_changes` with readable ids and no positions, lints, `render_diagram`, `focus_ui`), the vocabulary, composition conventions, editing a diagram a human arranged, and worked examples. The `modeling` guide, in this spirit:

- ArchWeave holds the architecture of this repository. The human sees and edits the same model in a browser. Keep it truthful to the code and readable by a person.
- Start with `get_context` whenever the request refers to what the human sees or selected.
- Model in levels. Top level: the system's apps, services, stores, external systems and actors, at most about a dozen nodes. Inside each: its components. Inside those, modules only where it helps. Prefer 5 to 9 children per element.
- Names are what a developer would say out loud. Summaries are one plain sentence about responsibility, not implementation.
- Every built element carries code refs to the files that best show it: entry points, the main class, the schema. Three precise refs beat twenty. Use `symbol` and line ranges when you know them.
- Model schemas that cross boundaries or that people argue about: entities, API payloads, events, config. Give fields with types, link fields to other schemas with `ref`, attach an example for wire formats, and connect producers and consumers.
- Add flows for the handful of scenarios that explain the system: a request end to end, a background job, an agent loop.
- Use relation `label` for the verb ("places order"), `technology` for the protocol, `schemaIds` for what travels.
- Send one `apply_changes` per coherent step with a `summary` the human will read in the activity feed.
- After changing code: `find_by_code` for the touched paths, update the affected elements, set `status`, fix code refs, resolve notes you handled with `resolveNotes`.
- Planned elements and open human notes are design intent. Implement toward them; do not delete or reshape them without being asked. If the code cannot match the plan, add a note explaining why.
- Do not set layout. The browser arranges new elements. On diagrams, leave positions out: the server arranges them.
- Use `focus_ui` to show the human what you are talking about.
- Check the applicable requirements before designing or building. Use `proposed` for uncertain constraints and `accepted` for binding ones. Link them to the decisions they motivated. Agents may accept requirements and settle delegated choices directly.
- Decisions and questions (a short section, with the status meanings): before asking the human a design question, look it up (`get_element` lists the decisions on an element and its ancestors, `list_decisions` and `search` find others); a decided record is binding. Record a question for the human as `open` (options in `context`), an assumption made to keep going as `assumed` (and say so), the human's answer at once as `decided`, in their sense, and work it into the model. When asked to choose, record the delegated decision and rationale. Supersede a settled decision when it changes. Mark a rejected assumption `dropped`. Notes are tasks, decisions are answers worth keeping: one per question, only what should outlive the session.

## 5. Web UI

React, Vite, `@xyflow/react` for the canvas, `elkjs` for automatic layout, `zustand` for state. In production the server serves the built UI from `dist/web`. In development (`src/server/dev.ts`) it runs Vite as middleware instead, on the same port.

### 5.1 Principles

- **The canvas is the page.** Chrome floats over it in small pieces and gets out of the way. No sidebars that are always open, no headers above panels, no captions explaining what a panel is.
- **One accent per author.** The human's selection and edits are cobalt. The agent's activity is saffron. Nothing else in the interface uses those two hues, so a glance tells who did what. The tones of drawn diagrams are content, not interface: they are chosen beside the two author hues, not from them (the diagram blue leans to steel, its amber to ochre), so a toned shape never reads as selected or as touched by the agent.
- **Threads carry the meaning.** Relations are drawn as calm, thin threads. Selecting an element brings its threads and neighbors forward and lets the rest recede. This focus behavior is the signature of the product and the main tool for reading a dense diagram.
- **Words are scarce.** Diagram nodes show a name, and at comfortable zoom the full summary. Everything else appears in the inspector on selection. Explanations live behind `?`.
- **Nothing is cut off.** No text on a canvas or in a panel is ever shortened with an ellipsis or clipped: names, summaries, field names, field types, technology, labels, paths and list entries wrap, and their container grows to fit. To reduce density the interface hides a whole kind of content (the "names only" view option hides summaries; neighbor chips never had them), it never shows half of it. A diagram the reader cannot fully read is useless.
- **Keyboard first, pointer complete.** Every action is reachable both ways. While a dialog, the palette or the export dialog is open, no global shortcut acts.

### 5.2 Visual language

Tokens (CSS custom properties on `:root`, dark values under `[data-theme="dark"]`; follow `prefers-color-scheme` until the user toggles):

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--canvas` | `#EDF0F3` | `#12161C` | Canvas background, a cool drafting grey |
| `--surface` | `#FFFFFF` | `#1B212A` | Nodes, panels |
| `--surface-2` | `#F5F7F9` | `#232A35` | Insets, hover |
| `--line` | `#D3D9E0` | `#313A47` | Borders, resting threads |
| `--ink` | `#17202B` | `#E8ECF1` | Primary text |
| `--ink-2` | `#5B6878` | `#98A4B3` | Secondary text |
| `--ink-3` | `#647284` | `#8997AA` | Tertiary, placeholders |
| `--human` | `#2456E6` | `#6E96FF` | Selection, human focus |
| `--agent` | `#D99A0B` | `#F2BC3D` | Agent activity |
| `--warn` | `#C2410C` | `#F08A5D` | Stale links |

Type: IBM Plex Sans (variable, `@fontsource-variable/ibm-plex-sans`) for interface text, IBM Plex Mono (`@fontsource/ibm-plex-mono`) only for real code: paths, symbols, field types, code view. Sizes 12, 13, 15, 18, 24. Sentence case everywhere. No uppercase labels, no letter-spaced eyebrows.

Nodes have a 10 px radius, a 1 px `--line` border and a faint shadow. Floating controls cast a wider shadow. Kind is shown by a small line icon at the node's top left and by silhouette where it helps: `store` has a cylinder-top hint, `queue` a pill, `actor` a circle badge, `external` a dashed-corner outline, `data` a card with field rows. Status: `planned` is a dashed border with a slightly transparent fill, `deprecated` strikes the name and fades.

All views share the same canvas color. A faint dot grid marks surfaces that pan and zoom and fades at low zoom. Documents, Requirements and Decisions use a centered reading surface in the same color as the panels.

Threads: 1.25 px, `--line` at rest, smooth step or bezier routed with rounded corners, small arrowhead. Label shown only while the thread is hovered or its relation is selected; a focused element's relations read in the inspector. Planned relations are dashed. A relation carrying a schema shows a small diamond at its midpoint; hovering it lists the schemas.

Focus: when something is selected, its threads take `--human`, neighbors keep full contrast, everything else drops to about 35% opacity (transition 160 ms). Clicking the empty canvas restores the whole picture.

Agent activity: elements the agent created or changed get a saffron ring that fades over about 6 seconds, and a saffron dot stays on them until the human selects them once. Removed elements fade out. Respect `prefers-reduced-motion` (no fades, static ring).

### 5.3 Layout

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ← → ◈ shop [Architecture Map  Requirements  …  Documents]             ⌕ ● ⤓ ?│
│                                                                ┌───────────┐ │
│                                                                │ Inspector │ │
│                     canvas                                     │ (only on  │ │
│                                                                │ selection)│ │
│                                                                │           │ │
│ − 80% + ⤢                                                      └───────────┘ │
└──────────────────────────────────────────────────────────────────────────────┘
```

- **Top left:** Back and Forward, then the mark and a breadcrumb of the current scope (or the open flow or diagram). Each crumb is clickable. The model name is the root crumb.
- **Back and Forward** move through the views and selections the human went through, never through changes (that is undo). The address holds the view (its key, scope, flow, open diagram, focused schema); each history entry holds the selection (elements, relations, diagram shapes and lines, the flow step), so Back restores both. A new view and a deliberate jump (following a link, a relation row, an activity entry, a linked shape, a palette result, the agent's `focus_ui`) add an entry; selecting on the canvas only updates the current one. Alt+← / Alt+→ and the browser's own buttons do the same. The buttons stay in place, quiet when there is nowhere to go; they know that from the entry's position and the furthest position reachable, both kept in each entry's history state, so a reload keeps them right. A restored selection drops what no longer exists.
- **Top center:** the view tabs, a seven-segment control: Architecture Map, Requirements, Decisions, Schemas, Flows, Diagrams, Documents. Keys `1` to `7`. Names and one-sentence summaries come from `VIEWS` in `shared/labels.ts`; a tab shows its view's icon and name, and its tooltip both name and summary. Every content icon is written once in `web/lib/icons.ts` (`ITEM_ICON`, and `VIEW_ICON`: a view takes the icon of what it holds); tabs, palette, pickers, embeds, sources and links read it there. Below 1360 px the other tabs keep only their icon. The address uses each view's key (`#/map`, `#/requirements`, `#/decisions`, `#/schemas`, `#/flows`, `#/diagrams`, `#/docs`); an address with any other key counts as none, so the page opens the view the server last saw, or the Architecture Map. Documents holds pages that embed model items as live views (`shared/docs`, `web/docs`); its address is `#/docs/<encoded document id>`.
- **View name and help:** the active tab names the view and carries an info button that opens the view's help on click (`chrome/ViewHelp.tsx`); the workspace repeats the name only atop the list rail.
- **Top right:** search (`⌘K`), agent presence, export, theme, help. Icon buttons with tooltips.
- **Bottom left:** zoom out, zoom level, zoom in, fit. Undo appears here after a change.
- **Right:** the inspector, 360 px, slides in on selection, closes with `Esc`.
- **Bottom:** the code drawer, opens when a code link is followed, resizable, closes with `Esc`.

Below 1220 px the view tabs take their own row; below 900 px the list floats over the canvas until an item is chosen and the inspector becomes a bottom sheet.

### 5.4 Architecture Map

Shows the children of the current scope (top-level elements at the root). Elements of kind `schema` are not shown here.

- **Neighbors.** Elements outside the scope that are related to something inside it appear as smaller, quieter context nodes at the edge, lifted to the highest ancestor that is not an ancestor of the scope. Relations are lifted the same way: a relation between two deep descendants is drawn between their visible ancestors, merged when several lift to the same pair (the thread shows a count, the inspector lists the underlying relations). Relations whose two ends lift to the same visible node are hidden.
- **Drill in:** double-click a node, or `Enter` on a selected node, or the small "n inside" pill on a node with children (tooltip "n elements inside", then "Click to open"). The canvas animates into the node. **Drill out:** `Esc` when nothing is selected, the breadcrumb, or `⌘↑`.
- A node with children shows a child count dot-row or a small "contains 6" on hover, not permanently.
- **Create:** double-click empty canvas, or `N`. A small inline composer appears at the pointer: type a name, pick a kind in the grid of all kinds below it or with `Tab`, `↑` `↓` (default `component` inside a scope and `service` at root), `Enter` creates. Created inside the current scope. The composer makes elements only.
- **Decision marks:** an inside node with decisions that still apply, about it or anything inside it, carries a small pill on its bottom edge, left (opposite "n inside"): an open glyph with the count that needs attention (open, assumed) in `--ink` and a decided glyph with the decided count in `--ink-2`. Its tooltip says first what it counts ("Decisions on this element and inside"), then the counts in the words of the view ("2 need attention (open or assumed) · 1 decided", zero parts left out), then "Click to list them"; no titles, so it stays three lines however many there are; a click opens Decisions filtered to the element including what is inside, with the default status chips: the same set the pill counts. The counts come from one pass over the decisions per model change (`decisions/filter.ts`), not per node. Neighbor chips show nothing. The view option "Decisions" in the bottom-left group (and a palette command) hides the marks; on by default, kept in localStorage. The node menu offers "Add requirement", "Add question" and "Add decision" about that node (see New records in 5.5).
- **Connect:** drag from a node's edge handle (visible on hover) to another node. The thread is created as `uses`; kind and label are edited in the inspector, with the label field focused.
- **Move into:** drag a node onto another to re-parent, with a clear drop highlight. Also available as "Move to…" in the inspector.
- **Delete:** `Backspace` or `Delete` on a selection. Deleting an element with children asks once.
- **Density:** automatic layout is compact. A scope with about ten elements and as many neighbors is readable at 80% zoom or more on a 1280 px wide window. Neighbors are name-only chips on the rim: callers on the left, callees on the right. Threads leave and enter nodes on the sides facing each other, spread along the side so they do not stack, and curve once; no loops, no detours.
- **Selection stays visible:** when the inspector opens over the selected element or its neighbors, the canvas pans just enough to bring the focused set into the free area.
- **Arrange:** positions persist per scope. New elements without positions are placed by ELK relative to the existing ones without moving them. A canvas that goes from empty to having nodes (an agent filled it) is fitted to the screen once, after placement. "Tidy" in the canvas context menu re-runs layout for the whole scope.
- Multi-select with shift-click and drag-box.

### 5.5 Requirements and Decisions

**New records.** A requirement, question or decision starts the same way from everywhere: "New" in its list or `N` there, the palette, the node menu on the Architecture Map, and Add in the element inspector. Its view opens with the inspector asking for the title, about the element it was started from (in a list, the filtered element; from the palette, none). `Enter` creates it and opens its text for writing; `Esc` or an empty title creates nothing (`inspector/NewRecordInspector.tsx`).

#### Requirements

The Requirements tab (`#/requirements`) lists all requirements, searchable by text, status and element with optional descendants. Select a row to edit its title, status, scope, description and related decisions. Each decision links back to its requirements. Use `N` to add a requirement and the download button to export the filtered list. Optional count marks on Architecture Map nodes open a scoped list and start hidden.

#### Decisions

The questions, assumptions and decisions about the architecture (`web/decisions`), in a centered 760 px reading column. No canvas, no rail. The address is `#/decisions`, with the selected decision as `#/decisions/<id>`, the element filter as `?about=<element id>` and, when it leaves out what is inside, `&only=1`; selecting a row is a deliberate jump, so Back closes the inspector again.

```
 ┌ Needs attention 2 [? Open 1] [◌ Assumed 1] ┐ [✓ Decided 1] [→ History 0]   New ▾  ⤓
 [▣ Checkout ×]  [This element 2 | Including inside 3]  [Filter decisions]

 Needs attention
   Open
 ?  Retry failed payments?                         ● 2 d ago
    ▢ Checkout
   Assumed
 ◌  Round prices per line                            yesterday
    ▢ Pricing  ▢ Checkout
 Decided
 ✓  Cache totals per cart                            3 d ago
    ▢ Pricing
```

- **Status glyphs.** Open is a circled question mark, assumed a dashed circle, decided a checked circle, superseded a circle with an arrow, dropped a slashed circle. They are ink tones, told apart by shape: open and assumed `--ink` (they wait for the human), decided `--ink-2`, the history `--ink-3`. Cobalt and saffron keep meaning human and agent only. Every glyph has a tooltip with the status meaning.
- **Filters.** The statuses are toggle chips with the same glyphs and words as the rows: Open, Assumed, Decided and History (superseded and dropped, with the superseded glyph). Any combination may be on; the default is everything but History. Open and Assumed sit in one quiet frame as tall as a chip (an ink hairline, no fill), led by "Needs attention" and its count (open plus assumed under the element and text filters). The word is a button: when the chips are not exactly Open and Assumed it shows only those, when they are it restores the default; `aria-pressed` says whether exactly the group is shown, and the frame's border darkens then. Inside the frame the chips toggle one by one as elsewhere, a little lower and without an outline while off. Each chip counts its decisions under the element and text filters; a chip with none stays, quieter. On reads as a filled ink chip, off as a quiet outline, never cobalt or saffron; each is a button with `aria-pressed` and its status meaning as tooltip. The second row holds the element filter: "All elements ▾", or the element's kind icon and name, which reopens the element picker (it shows each element's scope path), and `×` to clear it. With an element chosen, a two-way control "This element n | Including inside n" follows (default Including inside), each counting under the status and text filters. Including inside, the element's own chip stands out quietly in each row's about chips, so a row about something deeper reads as such. The text filter matches every word in the title, context, outcome and the names of the elements a decision is about. "New" offers Question (`N`) and Decision; the export button downloads `decisions.md` of the current list. A decision opened from elsewhere widens the filters just enough to be listed, never selected while hidden: its status chip turns on, "This element" widens to Including inside before the element filter clears, a text filter it does not match clears.
- **List.** Groups named like the chips: "Needs attention" with the quieter sub-groups "Open" and "Assumed", then "Decided" and "History", newest first, each (sub-)group only when it has rows. A row: status glyph, title, about chips (kind icon and live name; a click goes to the element on the Architecture Map), the relative date, a small saffron dot when the agent recorded it. A superseded title is struck through and followed by "→ successor", which opens the successor; a dropped one is only muted. A decision the agent changed carries the fading ring and the unseen dot as elsewhere.
- **Empty.** When the filters leave nothing: "No decisions match these filters."
- **Inspector.** For a decision: its glyph and title (click to rename); the status as a compact segmented control of all five, each with its meaning as tooltip; About (chips with `×`, Add opens the element picker; none reads "The whole project"); Context and the outcome as Markdown fields, the outcome labelled Answer (open), Assumption, Decision, or Outcome (superseded, dropped); "Superseded by" when the status is superseded or a successor is set, a picker of the other decisions that leaves out those it already replaces; "Replaces" listing the decisions it superseded; "Mentioned in" (the documents); quietly who recorded it and when, and when it was decided; Copy link (`[title](archweave:decision/<id>)`) and Delete in the footer.
- **Agent.** An agent change to a decision raises the toast; its Show, the activity entry and `focus_ui` with `decisionId` open the view with the decision selected. The UI state carries the selected decision and the element filter (not the status chips or This element).

### 5.6 Schemas

The place to find and discuss schemas. A real codebase has dozens of them, so this view never draws them all as one graph. It has two states on one canvas, both laid out deterministically (no stored positions).

**Catalog** (nothing selected). Every schema as a compact card: name, format tag, field count. No field rows, no threads. Cards are grouped by owner; each group has a quiet title (the owner's name, which jumps to that element on the Architecture Map) and groups of four or more use a full row of responsive columns. Schemas without an owner form the first group.

**Focus** (one schema selected). The selected card sits in the center with all its field rows (`name`, mono `type`, optional marker, a link glyph when the field refs another schema).
- Right column: the schemas it references, through field `ref`s and `references` relations. Threads run from the referencing field row to the target card.
- Left column: the schemas that reference it, with the thread starting at their referencing field row.
- Neighbor cards show their name, the rows involved in the link, and a quiet "n more fields" line; they are one hop only.
- Below the center card: the elements that produce, consume, read or write it, as small quiet nodes grouped by verb. Clicking one jumps to it on the Architecture Map.
- Clicking a neighbor card moves the focus to it with a short transition. Back (the app's button, Alt+←, or the browser's) returns to the previous focus. `Esc` returns to the catalog.

Shared by both states:
- A slim list rail on the left (the only persistent side element, 220 px, collapsible) lists all schemas grouped by owner, with a filter field. The filter also narrows the catalog. Selecting an entry focuses that schema. This is what makes any schema reachable in one step.
- Fields are edited in the inspector: add, rename, retype, reorder, link to another schema (never the schema itself), mark optional. The example payload is an editable code block.
- From anywhere, `⌘K` then a schema name jumps here in focus. From the Architecture Map, the inspector of an element lists the schemas it touches; clicking one jumps here with it focused.

### 5.7 Flows

A flow list (same rail position as the schema list) and, for the selected flow, a sequence diagram: participants as columns in order of first appearance, steps as numbered arrows top to bottom, schemas carried shown as a small chip on the arrow. Numbering is appropriate here because steps are a sequence.

- Fit flow to width shows all participants together. Toggle it again to read the flow at actual size. Image exports keep the full resolution.
- Selecting a step shows its description, schemas and code links in the inspector.
- `←` / `→` or `J` / `K` steps through; the active step is cobalt, earlier steps stay at full contrast, later ones recede.
- Participants link back to the Architecture Map.
- Steps are added with "Add step" at the end of the diagram (pick from, to, label), reordered by drag, edited in the inspector.

### 5.8 Diagrams

Drawings beside the model, made by the human or the agent to explain one idea to people: a checkout path for a design review, a deployment sketch for a customer document. A diagram is never the model; it may point at it. Everything on the canvas is drawn by the shared renderer (`shared/diagram`), so what the editor shows is exactly what the SVG and PNG exports contain.

- **Check diagram.** The checklist button beside the title runs the same layout checks as MCP. Choosing a finding selects its shapes and connectors and brings them into view without moving anything.
- **List and header.** A diagram list on the left (same rail as Flows, with a filter and "New diagram"). The open diagram's name is the last crumb; a quiet header over the canvas holds its name and summary, editable in place, and a menu: Add from model…, Tidy (arranges every shape afresh after a confirm), Duplicate, Export image…, Delete.
- **Empty states.** An empty diagram: double-click to place a box, or pick a shape below.
- **Create.** A small shape toolbar floats at the bottom center: box, group, note, text, then pill, cylinder, diamond, actor, and "From the model" (a picker that places a shape linked to an element, flow or diagram). Choosing a kind arms it; the next click places the shape there with its text open; `Esc` disarms. Keys `B` box, `G` group, `S` note, `T` text. Double-click on empty canvas, or `N`, places a box and starts typing. A shape placed and named is one change; `Esc` while naming it places nothing.
- **Text.** Double-click a shape, or `Enter` on the selected one, edits its label in place, in the position, font, size and alignment the renderer draws it. `Enter` commits, `Shift+Enter` breaks the line, `Esc` cancels. The shape grows while the text needs it. A linked shape without text shows the linked item's live name; typing gives it its own text, clearing it brings the live name back. Double-clicking a line edits its label the same way.
- **Move and arrange.** Shapes snap to an 8-unit grid and line up with the edges and centres of nearby shapes, with a thin guide while they do. Shift-click and Shift-drag a box select several; they move together. Moving a group moves what is inside it. A shape dropped with its centre inside a group joins it, with the same drop highlight as "move into" on the Architecture Map; dragged out, it leaves. Arrow keys nudge by 8 (with `Shift` by 1). Resize handles appear on the one selected shape; edges land on the grid and a shape never gets smaller than its text. Each finished gesture is one change, undone with `⌘Z`.
- **Connect.** Drag from a handle on a shape's side to another shape. Released over empty canvas, the line ends in a new box with its text open, so a chain of boxes is drawn in one motion. A selected line shows grips at its ends; dragging one to another shape moves that end.
- **Keys.** `⌫` deletes the selection, `⌘D` duplicates it with an offset, `⌘C` / `⌘V` copy and paste shapes with the lines between them (also into another diagram, with fresh ids), `⌘A` selects everything, `]` / `[` bring to front and send to back. None of them act while a text field has focus.
- **Links.** A linked shape carries a small quiet link glyph; clicking it (or the row in the inspector) goes to the element on the Architecture Map or in Schemas, the flow, or the other diagram.
- **Inspector.** For shapes (one or several): shape kind, tone (seven swatches in the renderer's colours for the current theme), fill, outline, text size, as compact segmented controls; for one shape also its text, detail and link (pick, open, unlink). Effective values are shown, and only what the human chooses is written: choosing the kind's default clears the property. Line controls include label, line, ends, route, tone and Reverse. From and To pin either end to a side. Auto frees one end and Unpin sides frees both. Selection outlines and handles are cobalt and drawn outside the shape, so they never change how it looks.
- **Promote** is always an explicit act. On an unlinked shape, "Make this an element…" picks a kind (suggested from the silhouette: cylinder store, pill queue, actor actor, group system, otherwise component) and creates a planned element named after the first line of the text, with the detail as summary, linked to the shape in the same change. On a line whose two ends link to elements, "Make this a relation" adds a `uses` relation with the line's label.
- **Seed.** "Add from model…" picks elements to draw; the server places them with the relations among them. On the Architecture Map, "Draw as diagram" (palette and node menu) starts a new diagram from the selected elements, named after the scope or the first element.
- **Agent.** When the agent draws or changes a diagram, the toast's "Show" opens it and the shapes it touched carry the saffron ring. Changes arriving under the human's hands keep the zoom and pan, and an open text edit stays open. `focus_ui` with a diagram opens it, selects the shapes and fits them into view.

### 5.9 Documents

Pages beside the model (`web/docs`): the page tree on the left, the open page in a 720 px writing column, its sources in the margin to the right.

- **Page tree.** The rail ("Pages") shows the tree with twisties; its filter narrows it to a flat list of matches by name and summary. "New page" at its foot adds an untitled page last at the top level and opens it with the title selected; `Enter` in the title moves into the text. A click opens a page, double-click or `F2` renames, the row menu holds New subpage, Rename, Move up, Move down, Move to top level and Delete page (after a confirm; subpages move up one level; Undo brings it back). Dragging a row moves the page: over the upper or lower edge of another row it lands before or after it, over the middle it nests; a refused drop shows no mark. A page the agent changed while it was not open carries the saffron dot until opened. With no page open the first one opens.
- **Page heading.** The title and optional summary are edited in place. “Add summary” in the page menu appears only while the summary is empty. Clearing the text removes it. Enter in either field continues into the body. The editor and the HTML and print exports share the same typography.
- **Editor.** Tiptap 3 on ProseMirror, every top-level node one block carrying its id and sources. Blocks: paragraph, heading 1 to 3, bullet, numbered and task list, quote, code block, divider, table, embed; marks bold, italic, code, strike, link; Markdown shortcuts (`#`, `-`, `1.`, `[]`, `>`, ```` ``` ````, `---`). A table is a GFM table: a cell holds one paragraph of inline content, and the first row is the header and stays first (Row above and Delete row are off in it); a bar above the table adds and removes rows and columns and deletes the table. `/` opens the slash menu (text styles, lists, quote, code, divider, table; Diagram, Flow, Schema, Element, Decision, Link to…), not in code or table cells. `@` at the start of a word opens the target picker and inserts a link named after the item; `Esc` types the `@` after all. The selection bubble offers bold, italic, code, Link (`⌘K`) and Add source (`⇧⌘K`); with the caret in a link it names the target and offers Open (a link to a block scrolls to that block and highlights it) and Remove link. With a caret, `⌘K` stays the palette.
- **Sources and links.** Block sources are chips in the right margin with the item's live name: a click opens the item, `×` removes the source, a missing target is marked. A "Linked from" footer lists the pages linking here.
- **Block handle.** Hovering a block shows a handle in the left margin. Dragging it (or an embed itself) moves the whole block between blocks, keeping its id; clicking it offers "Copy link to block" (`[Page](archweave:doc/<id>#<block>)` as text, a link as HTML). `Alt+Shift+↑` / `↓` moves the block holding the caret.
- **Requirements and decisions lists.** Insert `/requirements` or `/decisions` in Documents. Choose entries in order or save a live filter by element, descendants, status and text. Both modes show current values. Fixed entries count as document mentions. Live filters mention their scope element. Existing element decision views still render.
- **Embeds.** A framed block with the item's icon, live name and kind; on hover or selection a view switch (when the item has more than one view), a caption toggle (the caption wraps under the view) and Open, a deliberate jump to the original, so Back returns to the page. A decision embeds as a card (status, what it is about, the outcome under its label, "Superseded by" when replaced); an element's view switch also offers "Decisions", a table of the decisions about it and inside it. The pickers (`@`, "Link to…", Add source) offer decisions too, and a link or source to one opens it in Decisions. A missing item shows "This flow no longer exists". An embed chosen in an empty paragraph takes its place, otherwise it goes below the block.
- **Sync.** The editor is the working copy (`editor/sync.ts`; the decisions are pure, in `editor/syncPlan.ts`). It reaches the store through `DocChannel` (`state/docChannel.ts`), the seam that sends patches, follows snapshots, holds unsent edits for Undo and warns. 400 ms after the last change the changed blocks go out as one patch, one patch at a time: inserts, removals and moves by comparing block ids with the last acknowledged blocks, and per changed block only its text or its sources, every changed text and every removal with `expect`. A block counts as edited only when it serializes differently from how the editor writes its stored text. A snapshot is merged block by block once no patch is in flight and it holds the last acknowledged one: a block the human has not touched takes the server's version, outside the undo history and with the caret kept in its block; server moves apply while the human has not reordered. A conflict shows as a card beside the block:
  - both changed a block: the human's text stays and is held back from patches; the card quotes the server's text and offers Keep mine and Take theirs;
  - the human deleted a block the agent changed: it comes back with the agent's text; Delete anyway or Keep it;
  - the agent removed a block the human is editing: no card; the human's text wins and the block is sent again.
  A conflict clears when both sides reach the same text or the server is back at the common ancestor; then the human's edit is an ordinary unsent one and is saved like any other. A refused patch is sent once more without the blocks in conflict; other refusals and an unreachable server raise a toast. Leaving a page sends its last state after the patch in flight; a text conflict still standing is settled as Keep mine (the agent's version is in the journal and Undo brings it back, the human's draft exists nowhere else), a deleted block that came back stays.
- **Undo.** While the editor has focus, `⌘Z` is the editor's own undo. The global Undo (button, palette, `⌘Z` elsewhere) first sends the unsent edits of every page, then undoes on the server; when they cannot be saved, or a text conflict holds the human's draft back, it undoes nothing and says "Undo skipped: the page has changes that are not saved yet". On the server a page's quick patches are one undo step (see Store).
- **Agent.** An agent change to a page raises the toast; its Show and the activity entry open the page. `focus_ui` with `docId` opens the page and scrolls to and highlights `blockId`. The UI state carries the open page and `docSelection`: the block, the selection as seen and as written in the block's Markdown (found by serializing the block with markers at the selection's ends, widened so no formatting run is cut), which match it is, and the block's text as the editor shows it.
- **Page menu.** Copy (the page rendered statically in a light column, diagrams and sequence views as PNG, styles inline, with plain text beside it), Export HTML (`<id>.html`, self-contained and light whatever the app's theme: the CSS rules it uses, fonts as data, diagrams as inline SVG, no scripts, no requests; text through `marked` and `DOMPurify`, syntax colors for fenced code with a recognized language, each block with its id as anchor; page links as in Export (`<id>.html#<block>`, `#<block>` within the page, a missing page as text), model links as plain text; on screen a wide diagram shrinks to 60% and a wide sequence to 80% of its size at most, then scrolls sideways, on paper both fit the column), Print / PDF (the same HTML from a hidden frame through the browser's print dialog), Export Markdown (the page as in section 3, Export: `<id>.md`, or a zip with `assets/` when it holds diagrams); then Publish this page and Publish all pages (see Export, Publish; after the unsent typing, a toast names the count and the folder; edits that could not be sent do not stop it, and the toast says they are not included); then Add summary when empty, New subpage and Delete page. Exports read the stored page.

### 5.10 Inspector

For an element, top to bottom, with sections collapsed when empty and no section headers heavier than a 12 px `--ink-2` label:

1. Kind icon and name (click to rename), status control, technology.
2. Summary (single line, editable in place).
3. Description (rendered markdown, click to edit).
4. **Requirements** shows direct and inherited constraints and opens the scoped list. **Decisions** shows the decisions about the element that still apply, each a status glyph and title that opens it in Decisions; "n more inside" when its descendants have some, opening Decisions filtered to the element; "Add" (Question or Decision) starts a new one about the element (New records, 5.5).
5. **Code**: each ref as path, symbol and line range in mono. Click opens the code drawer at that location. Stale refs show in `--warn` with the reason. "Link code" opens a fuzzy file picker backed by `/api/code/files`.
6. **Schemas** (other elements): the schemas it touches with the verb. **Fields** (schemas).
7. **Relations**: incoming and outgoing, each a row that selects the other end. "Add" picks any other element, also one on another canvas, and a direction (to or from), creates a `uses` relation and opens it with the label field focused.
8. **Documents**: the pages that link to, embed or cite the element, with a mention count; one opens at its first mention.
9. **Notes**: open notes, a field to add one ("Note for the agent"), resolved notes folded away.
10. A quiet footer row: "Copy prompt" with a menu (Explain, Investigate, Change…) that copies a ready sentence referencing the element by name and id, for pasting into the agent. Delete.

For a relation: kind, label, technology, description, schemas carried (picker), code, the underlying relations when it is a merged thread. For a requirement or decision see 5.5.

Edits commit on blur or `Enter` and go out as a `ChangeSet`. Plain property edits (fields, summary, description, technology, code links, a relation's label) carry no summary, so the server describes them and coalesces quick ones into one journal entry (see Store).

### 5.11 Code drawer

Read-only view of the linked file with syntax highlighting (`highlight.js`), the referenced range marked and scrolled into view. Header: path (mono), a list of the elements linked to this same file as chips (code-to-architecture navigation), "Open in editor" (`vscode://file/<hostPath>/<path>:<line>`, shown when a host path is known), copy path. Selecting lines and pressing "Link lines <range> to <element>" (for example "Link lines 8–12 to Checkout") adds a code ref with that range to the selected element.

### 5.12 Search and commands

`⌘K` opens a centered palette: elements, schemas, flows, diagrams, requirements, decisions (status glyph, title, what it is about), and files that have links, each with kind icon and scope path. `Enter` navigates to it in the right view and scope and selects it. Commands also live here: export, tidy, toggle theme, undo, new diagram, new question, new decision, show or hide decisions on the canvas, and "Draw as diagram" while elements are selected on the Architecture Map. The palette and every picker narrow the same way (`web/lib/narrow.ts`): `:` or the filter button at the end of the field lists the groups the search holds and, under "Elements by kind", the kinds among its elements; the choice becomes one pill that only hides entries, `Backspace` in the empty field or its `×` drops it, and `Esc` first leaves the list.

### 5.13 Agent presence and activity

The presence button shows a dot: hollow when no agent has connected, saffron when one is present. Clicking it opens the activity popover: code links that need attention, then "n decisions need attention" (the open and assumed decisions, each with its glyph and what it is about; a click opens it), then open notes across the model (author color, the full text, the owning element; clicking one goes to the element; no section when there are none), then journal entries newest first, each with author color, summary and relative time; clicking an entry selects what it touched. When no agent has ever connected the popover shows how to connect: the MCP URL and the one-line config, with a copy button.

When the agent applies a change while the human is looking, a small toast at the bottom center names the summary; clicking it navigates to the change. A `focus` event navigates immediately and shows the message in the same toast.

The browser reports `UiState` to the server whenever the view (`view`, its key), scope, flow, open diagram or page or selection (elements, relations, shapes and lines of the open diagram, or the page selection) changes (debounced 150 ms), and at once whenever the event stream connects or reconnects, so a restarted server knows the view without waiting for a click. With several tabs open, the tab the human last focused, clicked or typed in reports (it claims the report over a `BroadcastChannel`); the others stay quiet until they are used again.

### 5.14 Empty state

An empty model shows a single centered invitation on the canvas: a short sentence that the architecture can be drawn here or built by the agent, the MCP connection snippet with a copy button, and two prompts to copy, each the `prompt` of a playbook: one for existing code (`document-codebase`), one for a new project (`design-from-scratch`). It disappears with the first element.

### 5.15 Export

A small dialog: what (current scope or everything), which views (including Requirements and Decisions; the markdown export's sections carry the view names), format (Markdown document, Mermaid, JSON, PNG, SVG of the current canvas), include code links. One primary button, "Export".

In the Diagrams view, PNG and SVG are the open diagram, rendered by the image route (`GET /api/diagrams/:id/image`) rather than captured from the screen: theme (light by default, since exports mostly go into documents, or dark), background (canvas, white, transparent), PNG scale (1× to 4×, default 2×), and a live preview from the same route. "Export" downloads the file; "Copy image" puts the PNG on the clipboard where the browser allows it.

### 5.16 Help

`?` opens a sheet with the shortcut list (including the Diagrams keys), three short paragraphs on working with an agent (the first lists the playbooks, title and prompt, as the things to ask it for), one on decisions (questions and how they were settled, at the elements they are about; the agent records what it needs decided and what it assumed; nodes show what needs attention and what is decided, inside them too) and one on diagrams: drawings beside the model, shapes that link to model items, promote and seed, and that the agent draws and reads them too. It opens with the list of views, each with the name and summary its tab shows. Beyond that and each view's help (the info button in the active tab), the interface does not explain itself.

## 6. Running

- `npm run dev` for development (one process, one port), `npm run build && npm start` for a local production run inside any repository (`ARCHWEAVE_REPO_DIR=/path/to/repo`).
- Docker: a small multi-stage image. `docker-compose.yml` in this repository is the snippet users copy next to their code: it mounts the repository at `/repo`, stores data in `/repo/.archweave`, publishes `127.0.0.1:4317`.
- Agent connection: `{"mcpServers": {"archweave": {"type": "http", "url": "http://localhost:4317/mcp"}}}`.

## 7. Source layout and ownership

```
src/shared/      model.ts (contract), projection.ts (scope projection, lifting, focus sets; pure, tested),
                 requirements.ts (patches, applicable requirements and Markdown), recordFilter.ts (shared filters),
                 decisions.ts (status words, the decision patch, lookups along containment, the decision log),
                 playbooks.ts (playbook frontmatter parser, shared by server and browser)
src/shared/docs/ pages.ts (blocks and Markdown, the document patch, mentions, page tree), refs.ts, embeds.ts (views),
                 embedMarkdown.ts, pageExport.ts; pure, shared by server and browser
src/server/      main.ts, store, persistence, repo access, stale links, export, REST routes, MCP tools and prompts, guide,
                 playbooks.ts (loads playbooks/);
                 docViews.ts (documents as the agent reads them), publish.ts (pages to published/)
src/web/         React app
src/web/docs/ Documents view: DocsView (page tree), PageEditor, PageMenu, PageStatic and exportHtml (exports),
                 TargetPicker, pageActions, openRef; editor/ (schema, blocks, sync and syncPlan, block moves, menus,
                 slash, selection); embeds/ (live views)
src/web/requirements/ Requirements list, inspector, element section and links to decisions
src/web/decisions/ Decisions view: DecisionsView, DecisionRow, DecisionInspector, ElementDecisions
                 (element inspector section), glyph (status icons), actions, filter.ts and address.ts (pure, tested)
src/web/state/   the store; docChannel.ts, the seam between a page's sync and the store
playbooks/       the agent playbooks, one Markdown file per job (section 4.2)
scripts/         build helpers; migrate-data-dir.ts (`npm run migrate`, temporary)
plugins/archweave/ the plugin that installs ArchWeave into a repository
tests/           vitest: store, projection, export, pages, publish, decisions, REST and MCP end to end, playbooks (drift guards, plugin parity); tests/web: patch parity,
                 page blocks, page sync, block moves, the static page of the HTML export
```

Keep modules small and plainly named. No comments that restate code. No AI attribution anywhere.
