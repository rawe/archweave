# Concept B: Markdown files

A document is a plain Markdown file in the data directory. ArchWeave is a very good editor and renderer for those files, not their owner: they read on GitHub, diff in a pull request, and a coding agent edits them with the file tools it already has.

## Storage

```
.archweave/
  docs/
    overview.md
    guides/
      checkout.md
  published/            optional, written by "Publish": the same tree with every reference resolved
    guides/checkout.md
    guides/assets/checkout-flow.svg
```

- **Identity is the path** relative to `docs/` (`guides/checkout.md`). Folders are the hierarchy. The title is the first `# heading`, else the file name.
- **No front matter is required.** Optional keys: `title`, `order`.
- Not part of the model, the `ChangeSet`, the journal or undo. A small `DocFiles` service on the server owns the folder: list, read, write, move, delete, watch.

## Syntax

Standard Markdown (CommonMark + GFM tables and task lists) plus one convention, the `archweave:` URI:

| Purpose | Written as | On GitHub it shows |
| --- | --- | --- |
| Embed a view | `![Checkout flow](archweave:flow/checkout?view=sequence)` alone in a paragraph | the caption as alt text |
| Link text to a model item | `[the order service](archweave:element/order-service)` | a link that goes nowhere |
| Link to another document | `[Checkout guide](guides/checkout.md#payment)` (relative path, heading anchor) | a working link |
| Block source (provenance without visible text) | `<!-- sources: element/order-service relation/checkout-calls-billing -->` on the line above the block | nothing |

Nothing in a file is ArchWeave-only syntax a Markdown tool would choke on.

## Server

- `GET /api/docs` → tree `[{ path, title, hash, mtime }]`.
- `GET /api/docs/file?path=` → `{ path, content, hash }`.
- `PUT /api/docs/file?path=` `{ content, baseHash? }` → 409 with the current content when `baseHash` is not the stored hash. Atomic write.
- `POST /api/docs/move` `{ from, to }` renames the file or folder and rewrites relative links in the other documents. `DELETE /api/docs/file?path=`.
- The folder is watched; an event `docs` `{ path, hash }` goes to browsers on every change, whoever made it.
- A reference index (path → the `archweave:` refs and document links in it) is rebuilt per changed file. It answers "which documents mention this element" and finds broken references.
- Paths are confined to `docs/` (no `..`, no absolute paths, `.md` only).

## Editor

Milkdown (ProseMirror + remark): WYSIWYG over the Markdown text, the file content is the only source of truth.

- An image node whose `src` is an `archweave:` URI renders as `EmbedFrame` with the view from `?view=`; the view switcher rewrites the URI. Other images stay images.
- A link whose `href` is an `archweave:` URI renders as a reference chip and opens the item; a relative `.md` link opens that document.
- Slash menu and selection toolbar are small React overlays of ArchWeave's own over headless `@milkdown/kit`, with entries for the embed kinds and "Link to…". (Crepe was the first idea; see the prototype status for why it was not used.)
- Saving: 600 ms after the last edit, `PUT` with `baseHash`. On 409 or on a `docs` event for the open file while it has unsaved edits: a bar "Changed on disk" with "Reload theirs" and "Keep mine"; never a silent overwrite. Without unsaved edits the editor reloads in place: only the range that differs is replaced, so the caret and the embeds outside it stay.
- **Round trip.** Opening a file must not rewrite it. The file is only written after a human edit, and the serializer is configured to keep the common styles (`-` bullets, `#` headings, fenced code). A save writes only the top-level blocks that changed; every other block is copied from the file byte for byte, so a hand-written file is not normalized as a whole on its first save.
- A "Source" toggle shows the raw Markdown (CodeMirror) for what WYSIWYG cannot express.

## Management

The rail is a folder tree: expand, new document, new folder, rename (rewrites links), move by drag, delete. A broken-reference count sits at the bottom and lists them.

## Agent

Two doors, same files:

1. **File tools.** The agent works in the repository, `.archweave/docs/x.md` is a file. It reads and edits it like code. The watcher shows the change in the browser.
2. **MCP**, for agents without file access and for what files cannot say:
   - `get_context` in Docs: `document: { path, hash, title }` and `docSelection: { text, markdown, startLine, endLine, occurrence, before, after }`, line numbers of the saved file. The browser saves before it reports a selection, so lines match the file.
   - `list_documents`, `read_document(path)` → content, hash, resolved references, broken ones.
   - `edit_document(path, find, replace, occurrence?, baseHash?)` and `write_document(path, content, baseHash?)`. `find` must occur exactly once, or `occurrence` says which; otherwise an error with the matches and their lines.
   - `publish_documents(paths?)`.
   - `get_element` lists the documents mentioning it.

"Shorten this" is: `get_context`, then an edit of exactly that line range, by `Edit` or `edit_document`.

## Export and publish

- **Export** one document: Markdown with references resolved (embeds through `embedMarkdown`, `archweave:` links to plain text), HTML, print, clipboard, through the base helpers; HTML is rendered from the Markdown with `marked`, embeds swapped in.
- **Publish** writes the resolved tree to `.archweave/published/`, so the repository holds a copy every Markdown viewer renders completely. On demand in the prototype; on every change is a later option.

## Trade-offs

- Stable ids are weak: a path changes on rename. ArchWeave's own rename repairs links; a rename outside does not, and shows up as a broken reference.
- No block ids: addressing is by text and line. Good enough for an agent, less so for per-block history or comments.
- Concurrency is per file, not per block.
- Activity feed and undo do not cover documents unless the journal learns about files.
- WYSIWYG over Markdown limits the vocabulary to what Markdown has (no columns, no callout without a convention).

## Later

- Front matter `id` to survive outside renames.
- A configurable docs folder outside `.archweave/` (the repository's own `docs/`).
- Publish on change; a CI command `archweave publish`.

## Prototype status

Built on `feature/documents-markdown`. Demo data: `.local/docs-demo` with `docs/overview.md` and `docs/guides/checkout.md`.

### Implemented

- **Server.** `DocFiles` (`src/server/docFiles.ts`): list, read, write with `baseHash` (409 with the current content), move of a file or folder with relative links rewritten in every other document, delete, `mkdir`, atomic writes, path confinement (also through symlinks), a recursive watcher with a `docs` event to browsers, and the reference index (embeds, links and sources comments per file; mentions of an item; broken references). REST in `src/server/routes.ts`, pure helpers in `src/shared/docs/markdownFiles.ts`, publishing in `src/server/publish.ts`.
- **Editor.** Docs perspective with a folder-tree rail (new document, new folder, rename or move, delete, filter, broken references at the foot) and a Milkdown editor in a centered column: headings, lists, task lists, quotes, code, dividers, tables, Markdown shortcuts, slash menu, selection toolbar, `@` and Cmd-K links through `TargetPicker`, link card (open, change, unlink), live embeds with view switch and "Open", relative document links that open in place, sources comments as a quiet "Sources" line.
- **Round trip and conflicts.** Opening never writes. Autosave 600 ms after the last edit with `baseHash`; an outside change reloads in place, or shows "Changed on disk" with "Reload theirs" and "Keep mine" while there are unsaved edits; a deleted file offers "Restore mine". `tests/web/doc-roundtrip.test.ts` checks untouched files byte for byte, edits that touch only their block, stability on a second save, and embeds, links and comments surviving.
- **Inspector.** A "Documents" section on elements lists the files that embed, link or cite them.
- **Agent.** `get_context` in Docs returns `document` and `docSelection` (saved-file lines, `occurrence`, `before`/`after`, a hint how to edit exactly that text); `docUnsaved` warns when the human has edits in flight. Tools: `list_documents`, `read_document` (content, hash, references with names, document links, broken ones), `edit_document`, `write_document`, `move_document`, `publish_documents`; `get_element` lists documents; guide topic `documents`.
- **Export and publish.** Document menu: copy as rich text, export HTML (self-contained, static embeds), print / PDF, export Markdown (resolved), publish all to `published/` (also by MCP).

### Verified in a browser (port 4422)

Keyboard-only creation of a document with a heading, two paragraphs and a list, clean Markdown on disk after reload; embeds of a diagram, a flow in both views (the URI gets `?view=steps`, the default view drops it) and a data structure; a flow step renamed through `POST /api/changes` shows in the embed at once; "Open" and Back; selected text linked to an element with Cmd-K and to a document with `@`; renaming that document in the rail rewrote the links in both other files; the inspector section; `get_context` with a selection, `edit_document` of exactly that text and a `sed` edit of the file, both reloaded in place; the same sentence twice with the second selected gives `occurrence: 2` and the right line; context follows the tab the human clicks or types in; a human edit between the agent's read and write makes `edit_document` fail with the reason and writes nothing; an ambiguous `find` is refused with the lines; the changed-on-disk bar and "Keep mine"; exported HTML loads with no network request and shows the embeds; publish writes resolved Markdown (Mermaid, tables, an SVG asset); both themes.

### Deviations from this note, and why

- **`@milkdown/kit` instead of Crepe.** Crepe pulls in Vue, CodeMirror and KaTeX and renders its menus with Vue inside a React app; restyling it means overriding its own theme. The headless kit (MIT, as are ProseMirror and remark) plus about 500 lines of React overlays and commands is smaller and uses the ArchWeave tokens directly.
- **Block-preserving save.** Milkdown's serializer alone rewrites the whole file (escapes, list markers, emphasis style). The save compares top-level blocks with the loaded file and copies the unchanged ones from the source, so a hand edit stays a small diff.
- **No block handle, no "Source" toggle, no drag-and-drop in the rail.** Cut for time; rename or move takes a full path instead.
- **Front matter** is split off before the editor and put back on save (Milkdown does not parse it).
- **`archweave:` hrefs** are kept in `data-href`, because Milkdown's link `toDOM` blanks non-web schemes.
- **API details.** The 409 body is `{ error, current, details: { current } }`; `GET /api/docs` also returns folders and broken references; `POST /api/docs/folder` and `POST /api/docs/publish` exist; `write_document` requires `baseHash` to overwrite an existing file (`null` means create only); `move_document` is an MCP tool too, because an agent without file access has no other way to rename.
- **Several tabs.** The browser reports the UI from the tab the human last clicked or typed in (tabs tell each other over a `BroadcastChannel`), not only on window focus, which does not fire reliably.

### Known defects

- Empty paragraphs are dropped on save (Markdown has no empty paragraph); an Enter at the end of a document leaves nothing in the file until text is typed.
- Raw HTML other than a sources comment shows as quiet monospace text and cannot be edited in place.
- Hard line breaks, footnotes, reference-style links and HTML blocks survive only as long as their block is not edited; an edited block is serialized in Milkdown's style.
- Picking the default view writes no `?view=`; a hand-written `?view=` naming the default stays until the view is switched.
- In the `@` picker, documents rank below model items with similar names.
- A sources comment applies to "the next block" only by convention; nothing checks it.
- Element cards (non-data elements as embeds) are implemented through the existing `Embed` but were not checked in the browser.
- Writes follow symlinks inside `docs/` and `published/`.
- A file edited by another program between the hash check and the rename is overwritten: there is no lock (the window is small for a write, wider for link repair on move).
- `get_context` can locate a selection at an earlier passage when two passages differ only in Markdown escaping.
- Link repair on move also rewrites link-shaped text inside code fences.

### What a clean implementation should do differently

- Keep `DocFiles`, the shared Markdown helpers and the MCP tools largely as they are; they are small and tested.
- Make the block-preserving save a first-class, tested module with an explicit "normalize this block" path, and give tables, footnotes and HTML blocks their own round-trip tests.
- Decide early whether a "Source" mode is required; if so, CodeMirror over the same text with the same save, not a second editor state.
- Replace the module-level hand-offs in the rail (`focusOnOpen`, `renameDocument`) with a small docs UI store.
- Record document writes in the journal (actor, path) so the activity feed shows them; keep undo per editor.
