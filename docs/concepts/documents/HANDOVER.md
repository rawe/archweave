# Documents: handover for the implementation

State of 2026-12-06. Three concepts for the Docs perspective were prototyped and compared ([README.md](README.md)). The decision is made; this file says what was decided, where everything is, and what to do next.

**Status, 2026-12-07:** steps 1 and 2 of "Work to do" are done on `feature/documents-pages` and specified in [DESIGN.md](../../DESIGN.md); what is still open is in [a-pages.md](a-pages.md). Step 3 (collections and recipes) waits for the owner's decision; server-side PDF is a later task.

## Decision

**Concept A, Pages, is the product** ([a-pages.md](a-pages.md)): documents are pages of blocks with stable ids in the model, written in a Tiptap editor, changed by agents through block patches.

What the owner said about it, as requirements:

- The way of working in A is exactly right: writing like in Notion, live embeds with a chosen view, inline links to model items and other pages.
- **Block sources in the right margin are the feature he values most** (click a chip, land on the structure element a paragraph was written from). Keep and polish them; never trade them away.
- **Publish from concept B is wanted, definitely**: the resolved Markdown of the pages written into the repository's data directory, readable by any Markdown viewer.
- **Markdown download and HTML export must be in.** Both exist in the prototype; they have to be right.
- **Collections and recipes from concept C are a candidate, not a commitment.** He is not yet convinced that a document should show text straight out of structure elements. Propose a design and get his answer before building.
- **PDF**: he does not want the browser's print dialog as the PDF answer. A real PDF generated on the server is wanted, as a separate later task, because it brings dependencies. Do not build it now. The "Print" entry may stay as it is; do not present it as the PDF export.

## Where everything is

| What | Where |
| --- | --- |
| The branch to continue on | `feature/documents-pages` (checked out in the main checkout) |
| Approach-neutral base it was built on | `feature/documents` (ancestor of all three) |
| Concept B prototype, Markdown files | branch `feature/documents-markdown`, tag `prototype/docs-markdown` |
| Concept C prototype, living sections | branch `feature/documents-sections`, tag `prototype/docs-sections` |
| Tag of the A prototype as compared | `prototype/docs-pages` |
| Concept notes with "Prototype status" (implemented, deviations, defects, what a clean implementation should do differently) | this folder for B and C; A's note now lists only what is still open, its prototype status is at tag `prototype/docs-pages` |
| Demo data for A (pages "Checkout overview", "Glossary") | `.local/docs-demo/` (git-ignored) |
| Demo data of B and C, for reference | `.local/docs-prototypes/` (git-ignored) |

The worktrees of the prototypes are removed. Read B or C code with `git show prototype/docs-markdown:<path>`; do not check those branches out over this one and do not merge them.

Code worth reading before porting:

- Publish (B): `src/server/publish.ts`, `resolveMarkdown` in `src/shared/docs/markdownFiles.ts`, the `publish_documents` tool in `src/server/docTools.ts`.
- Collections and recipes (C): `src/shared/docs/resolve.ts`, `src/shared/docs/recipes.ts`, `src/web/docs/CollectionForm.tsx`, `CollectionQuery` in `src/shared/model.ts`.

## Run it

```
npm ci && npm run build
PORT=4421 ARCHWEAVE_DATA_DIR=.local/docs-demo node dist/server/main.js
# http://127.0.0.1:4421/#/docs/checkout-overview
ARCHWEAVE_URL=http://127.0.0.1:4421 node scripts/mcp-call.mjs get_context
```

Port 4317 and the repository's own `.archweave/` belong to the owner: develop against `.local/docs-demo`. `.archweave/layout.json` and `.archweave/diagrams/` carry his uncommitted changes; never stage them. In Docker: `docker build -t archweave-docs .` and run with the repository mounted at `/repo` and `ARCHWEAVE_DATA_DIR=/repo/.local/docs-demo` (this was done for all three prototypes; MCP works against the container).

At handover: `npm run typecheck` clean, `npm test` 443 passed.

## Work to do, in order

### 1. Make A mergeable

The prototype works end to end but took shortcuts. The list is "Known defects", "Not done" and "What a clean implementation should do differently" in the prototype's note (`git show prototype/docs-pages:docs/concepts/documents/a-pages.md`); what is still open is in [a-pages.md](a-pages.md). Judge each item; these are the ones that matter:

- **The seam between editor and store.** The editor sends patches with `api.applyChanges` beside the store's `commit`. Give it a proper document sync service that the global undo and the activity feed understand. Exercise the global Undo against unsent typing.
- **A block deleted in the browser while an agent edits it** wins without a conflict. Make it a conflict.
- **The snapshot event carries the whole model on every keystroke batch.** Decide whether documents need their own event now; measure with a long page first.
- **Tables** (no table node yet) and **moving blocks by drag**; nesting and ordering pages by drag.
- **Links to a block** (`archweave:doc/<id>#<block>`) are stored and exported but not followed in the editor.
- **Two unexplained observations** from testing (a tab that stopped applying snapshots until reload; a background tab not reporting its caret on the first click). Try to reproduce in a real foreground browser before dismissing them.
- **Never checked by anyone**: Copy as rich text (and pasting into Confluence), Print, and opening the HTML export from disk in a browser. The test browser could not operate the clipboard or the print dialog. Ask the owner to try them, or find a way to check.
- `docs/DESIGN.md` is the contract of the implementation and does not describe documents yet. Bring it up to date (model, persistence, MCP tools, the Docs perspective), then shrink the concept notes to what is still open.

### 2. Publish, Markdown download, HTML export

- **Publish**: write every page as resolved Markdown to `<dataDir>/published/` (embeds as Mermaid, tables and SVG files in `assets/`; `archweave:doc/…` links as relative paths; other `archweave:` links as plain text). Decide the file layout from the page tree (path by parent chain or flat by id; ids are stable, names are not). Offer it in the page menu ("Publish this page", "Publish all") and to the agent (an MCP tool or an `export` option). B replaced the whole folder on "publish all" so deleted documents disappear; keep that. `pageExport.ts` already produces the resolved Markdown of one page.
- **Markdown download**: exists (a zip with the `.md` and the SVGs). Known flaw: `archweave:` link-shaped text inside inline code and code fences is rewritten too.
- **HTML export**: exists, self-contained, no scripts. Verify in a real browser from disk; check a wide sequence view and a wide diagram for legibility.

### 3. Collections and recipes (only after the owner agrees to a design)

In C a `collection` repeats a view for every match of a query ("all data structures inside X"), and recipes generate a whole document ("Service dossier"). In A the natural form is a new embed kind beside the single-item embed, and recipes as "New page from…". The open question is the owner's: how much model text (summary, description) a page should show directly. Show him a small proposal with one working example before building the rest.

### Not now

- Server-side PDF (separate task, see Decision).
- Concept B's files-as-documents and concept C's bound editing of element text.

## How we work

- **Orchestrate, do not type everything yourself.** Implementation goes to subagents on Claude Opus 5.5 with effort high, each with a precise brief (goal, files to read, scope, what to verify, what to deliver). Do not stop running agents to switch them.
- **Independent review by GPT 6.2 Sol, reasoning high, priority tier (fast)**, read-only, after each substantial step. Its findings are input, not orders: triage them into fix, note as known, decline; prefer the fix with less surface. The code has to stay small and readable.
- **Verify in a real browser and over MCP, not only with tests.** Play the human's path (write, embed, change the source, link, select, let the agent edit, export) and the agent's path (`scripts/mcp-call.mjs`). Build the Docker image and test MCP against the container before calling a step done.
- **Report only what was checked, and say what was not.**
- **Everything in the repository is English**: code, comments, UI text, docs, commit messages. The owner writes and is answered in German.
- **No AI attribution**, no `Co-Authored-By` trailers, in commits, code, docs or pull requests (AGENTS.md).
- Commit in focused steps on the feature branch, files staged by name. Do not push, open a pull request or merge to `main` without being asked.
- AGENTS.md: prefer simple, maintainable, modular solutions.
