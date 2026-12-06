# Concept A: Pages

A document is a page of blocks that lives in the model, next to elements, flows and diagrams. The human writes in a block editor; the agent patches blocks by id. Everything goes through the one mutation path that exists, the `ChangeSet`.

## Data model (`src/shared/model.ts`)

```ts
DocBlock = {
  id: Id,                       // short, random, unique in the document ("b-k3f9x2"); never changes
  md?: string,                  // a text block: exactly one top-level Markdown block
  embed?: { item: ItemRef, view?: string, caption?: string },   // no view: the item's first view
  sources?: ItemRef[],          // provenance: the model items this block was written from
}
Document = { id: Id, name: string, summary: string, parent?: Id, order?: number, blocks: DocBlock[] }
Model.documents: Document[]
```

- **A block is one top-level node**: a paragraph, a heading, a whole list, a quote, a code block, a table, a divider, or an embed. A list is one block; its items are addressed through the text.
- **Text is stored as Markdown per block**, not as editor JSON. The stored form is readable in Git, the agent reads and writes the same text, and export is concatenation.
- **Links are ordinary Markdown links** with an `archweave:` URI: `[the order service](archweave:element/order-service)`, `[Checkout guide](archweave:doc/checkout-guide)`, to a block `archweave:doc/checkout-guide#b-k3f9x2`.
- **An embed in Markdown** (in `markdown`, in `get_document`'s body) is an image line in a paragraph of its own: `![caption](archweave:flow/checkout?view=steps)`. Splitting turns such a paragraph into an embed block, so the whole body round-trips as text.
- `parent` and `order` give the page tree. Both are optional; a document without them sits at the top, sorted by name.
- Persistence: one file per document, `.archweave/docs/<id>.json`, same rules as diagram files (canonical key order, defaults omitted, watched, reloaded on outside change, skipped with a log line when unreadable). Blocks stay in stored order.
- Integrity: `parent` must exist and not form a cycle; removing a document moves its children to its parent. A link or embed whose target is gone is kept and rendered as missing (the text is the human's), and reported by `get_document` as a lint.

## Changes

```ts
DocumentPatch = {
  id?, name?, summary?, parent?: Id | null, order?: number | null,
  markdown?: string,            // replaces the body: split into blocks; a block whose text is unchanged keeps its id
  setBlocks?:    [{ id, md?, embed?, sources?, expect? }],   // expect: the md the writer read; a mismatch rejects the change set
  insertBlocks?: [{ after?: Id | null, blocks: [{ id?, md? | embed?, sources? }] }],   // after null = at the start, omitted = at the end
  removeBlocks?: (Id | { id, expect })[],                   // expect as in setBlocks (an embed: its embed line): removes only the block the writer read
  moveBlocks?:   [{ id, after: Id | null }],
  replaceText?:  [{ block: Id, find: string, replace: string, occurrence?: number }],
}
ChangeSet.documents?: DocumentPatch[];  ChangeSet.remove.documents?: Id[]
```

Order within one patch: `markdown`, then removals, `setBlocks`, `replaceText`, inserts, moves.

`replaceText` is the selection edit. `find` is matched against the block's Markdown. Not found: error with the block's current text. Found more than once without `occurrence`: error with the count. `occurrence` counts from 1. Nothing is ever applied to a near match.

## Editor (`src/web/docs/`)

Tiptap 3 on ProseMirror, headless, styled with the existing tokens.

- Schema: paragraph, heading 1 to 3, bullet, ordered and task list, blockquote, code block, horizontal rule, table, `embed` (atom node with a React node view rendering `EmbedFrame`), marks bold, italic, code, strike, link.
- Every top-level node carries its block id (`UniqueID`). Splitting a block gives the new half a new id; the first half keeps the old one.
- Block Markdown in and out through `@tiptap/markdown`.
- Slash menu (`/`): text styles, lists, quote, code, divider, table, "Diagram", "Flow", "Data structure", "Element", "Link to…". `@` opens the target picker and inserts a link carrying the item's name. Markdown shortcuts (`#`, `-`, `1.`, `[]`, `>`, ```` ``` ````, `---`).
- Selection bubble: bold, italic, code, link to a model item or document, "Add source" (sets `sources` on the block the selection is in).
- An embed block shows its view switcher, caption toggle and "Open original" on hover or selection. The view names come from `embedViews`.
- Block sources appear as quiet chips in the right margin; a click opens the item.

### Sync with the server

- The editor is the working copy. 400 ms after the last keystroke the changed blocks are sent as one `DocumentPatch` (set, insert, remove, move by comparing block ids with the last acknowledged state), never the whole document.
- An incoming snapshot is merged per block: a block that changed on the server and has no unsent local edit is replaced in the editor without touching the undo history or the caret elsewhere. A block with an unsent local edit keeps the human's text; that edit is sent with `expect`, and a rejection shows the conflict on the block ("Changed by the agent while you were typing: keep mine / take theirs").
- Undo inside the editor is the editor's own. The global undo is not bound while the editor has focus.

## Agent (MCP)

- `get_context` in the Docs perspective: `document` (id, name, heading outline) and `docSelection`: `{ blockId, block: <md>, text, markdown, occurrence, before, after }`. `occurrence` is which match of `markdown` in the block the human selected, counted by the browser, so the same sentence twice in one block stays unambiguous. Without a selection: the block the caret is in.
- `get_document(id)`: blocks with ids, the whole body as Markdown, `linkedFrom`, lints (missing targets).
- `get_model` lists documents; `get_element` lists the `documents` that mention it; `search` covers document text.
- `apply_changes` takes `documents`. Creating a document is `{ name, markdown }`.
- `focus_ui` takes `docId` and `blockId`.
- `export` takes `document` and returns the resolved Markdown.
- Guide topic `documents`.

The UI state is reported per browser tab on focus and on change, so the context follows the tab the human is in.

## Traceability

- Inline links, embeds and block `sources` all count as mentions. `mentions(documents)` builds the index once per documents array (a `WeakMap`, so once per revision that touched documents).
- Docs: a "Linked from" footer lists documents linking here.
- Structure: the element inspector gets a "Documents" section.

## Export

- Markdown: block text joined by blank lines, embeds through `embedMarkdown`, `archweave:doc/…` links rewritten to relative `.md` paths, other `archweave:` links to plain text, optional "Sources" appendix.
- HTML / PDF / clipboard: blocks rendered to static React (Markdown through `marked` + `DOMPurify`, embeds with `static`), handed to the base helpers.

## Later

- Pinned embeds (frozen at a revision, with "update available").
- Synced blocks: a block of one document shown in another.
- Comments as notes on blocks, reusing `Note`.
- Per-block history from the journal.

## Risks

- Markdown round trip per block must be stable (parse, serialize, parse gives the same text); covered by a property test over the block kinds.
- The snapshot event carries the whole model. Large documents make it heavy; documents may need their own event when that shows.

## Prototype status

Built on `feature/documents-pages` as a working prototype. The four steps of the note (model and persistence, editor, sync, agent path) work end to end; tables and the drag handle were cut.

### Implemented

- **Model and persistence**: `Document`, `DocBlock` and `DocumentPatch` as above, `ChangeSet.documents` and `remove.documents`, one file per document in `<dataDir>/docs/<id>.json` with the diagram file rules, journal, undo, integrity checks (duplicate ids, parents, cycles), repair of unreadable entries on load. Splitting uses marked's lexer. The patch code is shared by server and browser (`src/shared/docs/pages.ts`) and covered by the parity test.
- **Editor**: Docs perspective with a page tree in the existing `Rail` (filter, new page, new subpage, rename by double-click or F2, delete), a 720 px column with a large title, Tiptap 3 (all MIT) with headings 1 to 3, paragraphs, bullet, numbered and task lists, quote, code block, divider, bold, italic, code, strike and links. Markdown shortcuts, slash menu, selection bubble.
- **Embeds and links**: embed blocks for diagrams, flows, data structures, elements and relations, with view switch, caption and "Open original" (Back returns). `@`, the bubble's Link and Cmd+K over a selection open the target picker and insert an `archweave:` link; Shift+Cmd+K or "Add source" sets a block source. Sources show as margin chips, "Linked from" as a footer, and the element inspector has a "Documents" section that opens the page at the first mention.
- **Sync** (`src/web/docs/editor/sync.ts`, decisions in `syncPlan.ts`): minimal block patches 400 ms after the last change, only the changed fields of a block (text or sources), `expect` on every changed text, a block counted as edited only when its serialization differs from the one it had when loaded, per-block three-way merge of snapshots without touching the caret or the undo history, a conflict card with "Keep mine" and "Take theirs".
- **Agent**: `get_context` reports `document` and `docSelection` (`blockId`, `block`, `text`, `markdown`, `occurrence`, `matches`, `before`, `after`, an `edit` hint with `expect`, or `caret: true`; no hint while the browser shows an unsaved draft of the block), `get_document`, documents in `get_model`, `get_element` (for elements, relations and flows) and `search`, `apply_changes.documents`, `focus_ui` with `docId` and `blockId`, `export` with `document`, guide topic `documents`.
- **Export**: page menu with Copy, Export HTML (self-contained, page links to `<id>.html`), Print / PDF and Export Markdown (a zip with the `.md` and the diagram SVGs).

### Verified in the browser

Keyboard-only page (title, heading, two paragraphs, list) unchanged after reload. Diagram, flow (both views) and data structure embeds; a flow step renamed through `POST /api/changes` shows in the embed. "Open original" and Back. A link to a data structure and to a second page; the inspector's Documents section and "Linked from". Agent path: selection read through `get_context` and changed with `replaceText` (only that text changes, the editor shows it); the same words twice in a block with the second selected (`occurrence: 2`); without `occurrence` the write is refused with the count. A human edit between the agent's read and write: `replaceText` and `setBlocks` with `expect` both refused, quoting the block as it reads now. An agent write into a block with unsent typing shows the conflict card; both choices converge. Agent edits to other blocks merge while typing without moving the caret. Two tabs on one page converge; two tabs on different pages: the context follows the tab last clicked or typed in. `focus_ui` opens a page and highlights the block. HTML and Markdown exports downloaded and read.

### Deviations from the note, and why

- `embed.view` is optional: the first view is the natural default, and the agent should not need to know view names to embed something.
- Embeds have a Markdown form (the image line above), so `markdown` and `get_document` can carry a whole page as text.
- `occurrence` is 1-based, as people count.
- The editor sends patches with `api.applyChanges` directly, not through the store's `commit`: the editor is already the optimistic copy, and a pending entry would apply the patch a second time.
- Persistence was generalised into one `ItemFiles<T>` class used for diagram and document files instead of a copy.
- `docSelection` carries `matches`, an `edit` hint and, when the stored block no longer holds the selection, a `hint` to read again. The context sits in `get_context`'s `ui` object, like the diagram context.
- A block the server removed while the human was editing it is kept and sent again (the human's text wins over a removal); the note said nothing about it.
- The editor's trailing empty paragraph is no block; an empty page has no blocks.
- With several tabs, the tab the human last focused, clicked or typed in reports the view (a `BroadcastChannel` claim). Reporting "on focus and on change" from every tab would let a background tab overwrite the context.
- The page title is 32 px, outside the type scale, to read as a page title.
- Cmd+K links a selection; with a caret it stays the command palette.

### Not done

- Tables (no table node in the schema yet), drag handle for moving blocks, nesting pages by drag (use "New subpage"), links to a block (`#b-…`) are kept and exported but not followed to the block in the editor.
- The round-trip test is example-based over every block kind, not a property test.

### Known defects and unverified

- Once during testing a tab stopped applying server snapshots (its page list and embeds stayed old while the event stream delivered) until it was reloaded; not reproduced afterwards, cause unknown. Once a freshly opened background tab did not report its caret on the first click; it did on the next. Both may come from the test browser's background tabs.
- The two-tab test ran in background tabs, where timers may be throttled, so the edits may have interleaved more than they would in a real race.
- Copy and Print / PDF were not checked in the browser (clipboard and print dialog); the HTML export was checked as a file, not opened from disk in a browser.
- A block deleted in the browser while an agent edits it: the deletion wins without a conflict.
- Export rewrites `archweave:` link-shaped text inside inline code and code fences.
- The global Undo button undoes document patches on the server and the editor follows; not exercised against unsent typing.
- `UniqueID` also gives the paragraphs inside list items ids; harmless, never stored.
- Every keystroke batch sends a whole-model snapshot to every browser, as the note's risk says.

### What a clean implementation should do differently

- Send document changes as their own event (the patch, or the changed blocks) instead of the whole model per snapshot.
- Give the editor a clear seam to the store: a document sync service with its own pending state that the global undo and the activity feed understand, instead of a class beside the store that calls the API itself.
- Merge text within a block for disjoint edits (a three-way merge of the block's Markdown) before falling back to the conflict card, so two people in one paragraph rarely conflict.
- Assign block ids only to top-level nodes with a small plugin instead of `UniqueID` on every paragraph.
- Make the page tree's order and nesting editable by drag, and add tables, both as their own blocks.
- Replace the example round-trip test with a property test over generated blocks.
