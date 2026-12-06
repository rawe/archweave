# Concept C: Living sections

A document is an outline of sections, and most sections are bound to something in the model. The document does not describe the order service a second time; it *shows* the order service: its name, summary, description and the views chosen for it. Text about a model item is written once, on the item. Free prose connects the sections.

This is documentation that cannot drift, at the price of freedom of form.

## Data model (`src/shared/model.ts`)

```ts
Section =
  | { id: Id, kind: 'prose', md: string, sources?: ItemRef[] }
  | { id: Id, kind: 'item', item: SectionItem, level: 1 | 2 | 3,   // SectionItem: element, relation, flow or diagram (not doc)
      show: { heading: boolean, summary: boolean, description: boolean, views: string[] },
      note?: string }                       // prose that belongs to this document only, shown under the item's own text
  | { id: Id, kind: 'collection', level: 1 | 2 | 3, title?: string,
      query: { of: 'elements' | 'data' | 'flows' | 'diagrams', inside?: Id, direct?: boolean, kinds?: ElementKind[], tag?: string },
      each: { heading: boolean, summary: boolean, description: boolean, views: string[] } }
Document = { id: Id, name: string, summary: string, sections: Section[] }
Model.documents: Document[]
```

- **`item`** renders the bound item: heading = its live name, then summary, description (Markdown), then each chosen view from `embedViews`.
- **`collection`** repeats that for every match, in tree order (depth first, siblings by name; flows and diagrams by name). A new service inside the scope appears in the document by itself. `direct` limits elements and data to the direct children of `inside`, or to the top level without it; the dossier's "Parts" needs it.
- **`prose`** is free Markdown: introductions, decisions, transitions.
- Persistence, canonical form and watching as for diagrams: `.archweave/docs/<id>.json`.
- Integrity: a section whose item is gone stays and renders as missing. `inside` must name an element when the section is written; removing that element later leaves the collection in place, rendered as missing.

## Changes

```ts
DocumentPatch = { id?, name?, summary?, sections?: Section[],          // full list
                  setSections?: Section-patch[], insertSections?: [{ after?: Id | null, sections }], removeSections?: Id[], moveSections?: [{ id, after }],
                  recipe?: { type, element?, flow?, inside? } }   // writes the recipe's sections in place of `sections`; not stored
ChangeSet.documents?: DocumentPatch[];  ChangeSet.remove.documents?: Id[]
```

Editing bound text is not a document change at all: it is the ordinary element, flow or diagram patch (`summary`, `description`, `name`). To make selection edits exact, text fields get a generic helper:

```ts
replaceText?: [{ field: 'summary' | 'description' | 'md' | 'note', find, replace, occurrence? }]
// on ElementPatch (summary, description), RelationPatch (description), FlowPatch and DiagramPatch (summary),
// and per section in setSections (md on prose, note on item sections)
```

with the same rule as everywhere: no exact match, no change, and the error carries the current text.

## Editor

- The page is the rendered document. Every section has a quiet left gutter: a link glyph on bound sections (hover names the source, click opens it), a drag handle, a menu (what to show, level, remove).
- **Bound text is edited in place** and saved to the model item. The first time in a session, a one-line hint says so ("This text belongs to Order service and changes everywhere it is shown").
- Prose sections and descriptions use one small rich-text field (Tiptap 3 with `@tiptap/markdown`, the same Markdown shortcuts everywhere).
- Between sections a "+" inserts: prose, an item (target picker), a collection (a small query form with a live count), or a view of an item.
- An outline panel in the rail lists the sections of the open document for jumping and reordering.

## Management: documents grow out of the model

- **Recipes** create a whole document from a starting point:
  - *System overview*: the top-level scope with its children as cards and the main flows.
  - *Service dossier* for one element: the item (with its relations table when it has relations), its direct children as cards, the flows that touch it, the data it owns, the diagrams that show it. Each collection only when it matches something now.
  - *Data dictionary*: a collection of data structures with field tables, for one scope or the whole model.
  - *Flow walkthrough*: one flow as sequence and steps, with the elements it passes as cards.
  A recipe only writes sections; the result is an ordinary document the human reshapes.
- **From the structure**: the element inspector gets "Document this" (runs the dossier recipe) and lists the documents the element appears in.
- The rail lists documents by name; no hierarchy in the prototype.

## Agent (MCP)

- `get_document(id)` returns the section list and the resolved Markdown the human reads.
- Composing a document is one `apply_changes` with `sections`; a guide topic `documents` lists the recipes as examples.
- Improving the text of a bound section is changing the element, which the agent already knows how to do.
- `get_context` in Docs: `document` (outline) and `docSelection: { sectionId, field, item?, text, occurrence, before, after }`. `field` and `item` say where the selected text lives, so "shorten this" goes to the right place: the element's `description`, or the section's `md`.
- `get_element` lists the documents that show it.

## Traceability

It is structural: a bound section's source is the section. For prose, `sources` and inline `archweave:` links work as in the other concepts.

## Export

The resolved document: bound sections become headings, text and the rendered views. Markdown through `embedMarkdown`, HTML / PDF / clipboard through the base helpers. An option adds a "Sources" appendix with ids and code references of the shown items.

## Trade-offs

- One text, many contexts. A description that serves the inspector and three documents has to be written for all of them; `note` gives a document-only addition, not a replacement.
- Documents can look generated. Prose sections and the choice of what to show are the tools against that.
- Element descriptions gain weight: they become published text. That is a feature when the model is the documentation, a burden when it is a scratchpad.
- Free-form layouts (a table with prose in cells, a paragraph between two items of a collection) are outside the concept.

## Later

- Overrides per section (show a shortened description in this document only) if `note` is not enough.
- Collections over relations, sorted and grouped.
- Recipes as editable templates stored in the data directory.

## Prototype status

Built on `feature/documents-sections` to see how the concept holds up in use. The data model, changes, editor, recipes, agent path and exports above are implemented; this section records what was learned.

### Implemented

- **Model and changes**: documents with prose, item and collection sections; `DocumentPatch` with `sections`, `setSections`, `insertSections`, `removeSections`, `moveSections` and `recipe`; `replaceText` with the exact-match rule on elements, relations, flows, diagrams and document sections. One file per document at `<dataDir>/docs/<id>.json`, written canonically and watched like diagrams; journal, undo, `expectedRevision` and integrity (duplicate document ids; a document file with duplicate section ids is skipped and logged like any other bad file). The browser applies document patches optimistically with the same shared function the server uses (`src/shared/docs/patch.ts`), covered by the parity tests.
- **One resolver** (`src/shared/docs/resolve.ts`) turns a document and the model into entries. The page, the HTML export, the Markdown export and the agent all read it, so they cannot disagree about what a document says.
- **Docs perspective**: a rail with the documents (filter, new) and the open document's outline (jump; reorder by drag or Alt+Up / Alt+Down). The page renders the document in a centred column. Title and summary are edited in place.
- **Editing**: prose, item notes and bound descriptions use one Tiptap 3 field with `@tiptap/markdown` (headings, lists, quote, code, the usual shortcuts) and a selection bubble (bold, italic, code, link to a model item or document as an `archweave:` link). Bound summaries and descriptions save to the item through the ordinary element patch, with a one-time hint. A field without unsaved typing takes over outside edits at once (inspector, agent, Structure), keeping the cursor; a draft is saved even when its field leaves the view. A field whose Markdown does not survive the editor unchanged (a table, a footnote, raw HTML) is shown rendered and edited as plain Markdown, so an edit never drops what the editor cannot represent.
- **Sections**: a "+" between sections inserts text, a model item, a view of an item, or a collection. The gutter handle opens the section settings (what to show, views, level, note, move, remove); the bound glyph opens the source.
- **Collections**: a query form (repeat for, inside, direct children only, kinds, tag, heading) with a live count. Collections follow the model: a data structure added over `POST /api/changes` appears in the data dictionary immediately.
- **Recipes** (`src/shared/docs/recipes.ts`, pure, tested): blank, system overview, service dossier, data dictionary (optionally for one scope), flow walkthrough. From the New document menu, from the agent (`recipe`), and from the inspector's "Document this".
- **Inspector**: a "Documents" section on elements lists the documents the element appears in (shown, in a collection, linked) and offers "Document this".
- **Agent**: `get_context` in Docs returns `document` (the outline) and `docSelection` with `owner`, `belongsTo` and `editWith`, the exact `replaceText` patch for the selected text. The browser reports the selection debounced and again when its tab gains focus, so the context follows the tab the human is in. `get_document` returns the sections with the current text of every bound item, and the resolved Markdown. Documents appear in `get_model` and `get_element`; `apply_changes.documents` with `recipe`; `export` with `document`; guide topic `documents`. A stale `replaceText` fails, applies nothing, says the text may have changed and quotes the current text.
- **Export**: Copy as rich text, Export HTML (self-contained: inline styles, fonts as data URIs, views as inline SVG), Print / PDF and Export Markdown (views as Mermaid and tables), with an optional Sources appendix (ids and code references of the shown items).

### Deviations from the note, and why

- `CollectionQuery.direct`: "the parts of a service" means its direct children. Without it, a dossier on a service with nested components lists every module.
- Collections are in tree order (depth first, siblings by name), not raw model order. Model order is insertion order, which reads as random.
- `replaceText` exists on relations, flows and diagrams too, so every bound text can be edited exactly, not only element text.
- Item sections show elements, relations, flows and diagrams, not other documents. A document inside a document raised questions (levels, cycles) the prototype did not need; documents are linked from prose instead.
- `DocumentPatch.recipe` was added for the agent: one call grows a dossier.
- The flow walkthrough writes its "Participants" heading as a prose section, so the human can rename or remove it like any other text.
- The service dossier only shows the relations view when the element has relations, and only adds collections that match something now. Empty "no relations yet" boxes made generated documents look dumped.
- `docSelection` gained `exact` (false when the selection spans formatting) and the agent view adds `editWith`, the ready patch. In testing it could be applied as given.
- A document's id comes from its first name and stays when it is renamed, like every other id in the model.

### Known defects

- **Selection mapping is a heuristic.** The browser sees rendered text; the model stores Markdown. The n-th visible occurrence of the selected text is assumed to be the n-th occurrence in the source. A selection across formatting (`**bold** and plain`) is reported with `exact: false`, and the agent must read the stored text first.
- **Concurrent edits to one field: last writer wins.** A field saves its whole text. If the agent changes a description while the human has unsaved typing in the same field, the human's save overwrites the agent's change. The agent's own writes are safe (exact match), the human's are not.
- "Document this" twice creates a second dossier; there is no notion of "the dossier for this element".
- Every editable text is its own Tiptap instance. A dossier with forty parts mounts forty editors; fine at prototype scale, wasteful beyond.
- Wide sequence views (twelve participants) are scaled down in the HTML export until their labels are small.
- Creating a document whose id equals a skipped (unreadable) file overwrites that file.
- One change set cannot create an element, seed a diagram with it and embed that diagram in a document.
- Flow walkthrough: two participant ids sharing their first 78 characters give duplicate section ids.
- The browser's optimistic apply resolves a recipe before the removals of the same change set; the server resolves it after them.

### Verification

In the browser on port 4423: "Document this" on a service, then reshaping the dossier (removed a section, added a prose introduction, switched the lead's view, added a note); editing a bound description in the document, seeing it in the inspector, editing it there and seeing it in the document; a data dictionary for one scope, then a data structure added over `POST /api/changes` appearing in it; a blank document with prose, a link to a structure element, a flow in both views and an embedded diagram, persisted across a reload; the inspector "Documents" section; outline reordering by keyboard; both themes. Agent path with `scripts/mcp-call.mjs`: `get_context` then `replaceText` on a bound description and on a prose section; the same sentence twice with the second occurrence selected; a human edit between the agent's read and write (rejected, current text quoted); two tabs on different documents, context following the focused one; a dossier created over MCP with `recipe`. Exports: the HTML file opened on its own (no requests, views visible) and the Markdown read through.

Not verified in the browser: Copy as rich text (the headless browser never answers the clipboard request) and Print / PDF (a print dialog); outline reordering by drag (only by keyboard); tab focus was switched with synthetic focus events, not by switching real windows.

### What a clean implementation should do differently

- **Map selections through the editor, not through text search.** Serialize Markdown with a position map (ProseMirror position to source offset) so `docSelection` names an exact source range; `replaceText` can then carry the range as a check instead of relying on occurrence counts.
- **Save edits as replacements, not whole fields.** The editor should send what changed (a `replaceText` of the edited span against the text it started from). Concurrent edits to different sentences of one description would then both land, and a real conflict would be reported to the human the way it is to the agent.
- **Mount editors on focus.** Render bound texts and prose statically and turn one field into an editor when it is focused.
- **Give recipes an identity.** Record which recipe and starting point made a document (not to re-run it, but so "Document this" can open the existing dossier and the inspector can say "documented in").
- **Keep the resolver as the single source of what a document says.** It paid off: page, exports and agent never disagreed, and the parity tests keep the optimistic path honest.
