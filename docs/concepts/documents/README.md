# Documents: three concepts

> Historical notes from before the vocabulary in `AGENTS.md`: the "Docs perspective" here is the **Documents** view (key `docs`), "perspective" means view, and "structure elements" are elements on the **Architecture Map**.

ArchWeave gets a fifth perspective, **Docs**: documents a developer writes like in Notion, that show the model's other content (diagrams, flows, data structures, structure elements) as live references, link text back to the model for traceability, link to each other, and export to Markdown, HTML and PDF. A connected agent must read, create and edit them as easily as the human.

These notes describe three ways to build that. Each is a coherent whole (what a document *is* decides how it is stored, edited, embedded into, managed, changed by an agent and exported), and each has a prototype on its own branch.

| | A. Pages | B. Markdown files | C. Living sections |
| --- | --- | --- | --- |
| A document is | a list of blocks in the model | a `.md` file in the data directory | an outline of sections bound to model items |
| Note | [a-pages.md](a-pages.md) | [b-markdown-files.md](b-markdown-files.md) | [c-living-sections.md](c-living-sections.md) |
| Branch | `feature/documents-pages` | `feature/documents-markdown` | `feature/documents-sections` |
| Stored as | `.archweave/docs/<id>.json`, one block per entry | `.archweave/docs/**/*.md` | `.archweave/docs/<id>.json`, one section per entry |
| Written through | `ChangeSet` (REST and `apply_changes`) | file read/write with a content hash | `ChangeSet` |
| Editor | Tiptap 3 (ProseMirror), headless | Milkdown (ProseMirror + remark), Markdown is the source | section outline; small rich-text fields |
| Other content appears as | embed block with a chosen view | image-style reference `![caption](archweave:flow/checkout?view=steps)` rendered live | the section itself: the item's own texts plus chosen views; collections repeat per match |
| Text to model links | inline link + block sources in the margin | inline link (`archweave:` URI) | inherent: a bound section *is* its source |
| Stable addresses | document id, block id | file path, heading anchor | document id, section id |
| Management | page tree (parent, order) | folder tree | recipes ("Service dossier"), documents per element |
| Agent edits | block patches, `replaceText` on the selection | its own file tools, or `edit_document` | section list; text edits go to the model item |
| Conflict rule | `find`/`expect` must match the stored block | content hash / `find` must match | revision / `expect` on the field |
| Strongest at | free writing with exact addressing | Git, review, no lock-in | documentation that cannot drift |
| Weakest at | Git readability of the stored form | block identity, concurrent edits | free-form prose |

## Shared base (`feature/documents`)

All three build on the same approach-neutral parts:

- the `docs` perspective and `docId` in the address and the reported UI state;
- `ItemRef` and the `archweave:<type>/<id>` URI (`src/shared/docs/refs.ts`);
- embed views, live from the store, with a static mode for export (`src/shared/docs/embeds.ts`, `src/web/docs/embeds/`);
- Markdown rendering of embeds (`src/shared/docs/embedMarkdown.ts`);
- HTML, print (PDF) and rich clipboard export helpers (`src/web/docs/exportHtml.ts`);
- the target picker (`src/web/docs/TargetPicker.tsx`).

## Decisions that hold for every concept

- **A reference is never a copy.** A document stores the id of what it shows and the view to show it in. The picture, table or name is produced when the document is rendered, so a change of the source appears everywhere.
- **Export freezes.** An exported file carries the rendered state of every embed and needs no running ArchWeave.
- **An agent never guesses.** A write names the text it means to replace. When that text is not there any more, nothing is applied and the error carries the current text.
- **Traceability reads both ways.** A document shows where its statements come from; a model item shows the documents that mention it.
- **PDF is the browser's print of the HTML export.** The container has no headless browser and gets none.

## How to compare the prototypes

Each branch runs on its own port against a copy of this repository's model (see the note of each concept). Walk the same path in all three: create a document, write a heading and two paragraphs, embed a diagram, a flow and a data structure, change the flow in the Flows perspective and return, link a sentence to a structure element, link to a second document, ask a connected agent to shorten a selected sentence, export HTML and Markdown.
