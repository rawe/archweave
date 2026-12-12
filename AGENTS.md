## Project Overview

**ArchWeave** is a lightweight, self-hosted, AI-native web application for collaboratively modeling, visualizing, and documenting software architectures.

It runs alongside an existing codebase via Docker Compose, with persistent data stored in a mounted, Git-trackable directory.

## Core Concepts

- **Human-Agent Collaboration:** Developers and coding agents work together on the same architecture.
- **Visual Modeling:** Interactive, editable diagrams for infrastructure, software components, services, APIs, data flows, AI agents, and schemas (JSON/XML).
- **Bidirectional MCP Integration:** Coding agents can read and modify architecture models. The MCP server also exposes the user's current UI selection and context.
- **Codebase Awareness:** Coding agents analyze repository code and reflect its architecture in ArchWeave. Architecture models can also provide context back to agents.
- **Native Data Model:** Architecture is persisted in ArchWeave's own structured format, independent of diagram rendering.
- **Export:** Configurable exports for diagrams and architecture documentation.

## Technical Context

- Web application with integrated MCP server.
- Lightweight, Docker-based, repository-local deployment.
- File-based persistence without mandatory external infrastructure.
- Shared architecture model accessible through both UI and MCP.

## Vocabulary

Every visible name is written once, in `src/shared/labels.ts` (`TERMS` and `VIEWS`: name and one-sentence summary per view). Tabs, view headings, the help sheet, exports, tool descriptions and guides read it from there. The interface is English only; the German terms are for conversations and specifications, not a localization. This table is the only place German terms are written: code, comments, documentation, guides and playbooks stay English.

| English | Deutsch | Meaning | Stable key |
|---|---|---|---|
| Architecture Content | Architekturinhalte | Umbrella term for everything the views hold. | |
| Architecture Model | Architekturmodell | The one shared technical model behind every view, read and changed through the UI and MCP. | |
| Views | Ansichten | The tabs. | field `view` |
| Architecture Map | Architekturkarte | Zoomable view of the components and their relations. | `map` |
| Requirements | Anforderungen | What must hold, project-wide or for specific elements. | `requirements` |
| Decisions | Entscheidungen | Choices behind the design, open questions, assumptions. | `decisions` |
| Schemas (one: Schema) | Schemata (eins: Schema) | Definitions of fields, types and references for entities, messages and payloads: the shape of data, never the data itself. Each one is an element of kind `schema`. | `schemas` |
| Flows | Abläufe | How elements work together, step by step. | `flows` |
| Diagrams | Diagramme | Drawings made separately. A diagram is never the Architecture Map. | `diagrams` |
| Documents | Dokumente | Pages about the architecture with live embeds. | `docs` |

Use only the terms in this table, in text, names and comments. "Doc" and "docs" are the accepted short form of document and documents, in text and in code; the tab and heading still read "Documents".

### Internal names and stable keys

- A view key (`VIEW_KEYS` in `src/shared/model.ts`) is the current term in kebab case; Documents is `docs`, since doc is the accepted short form of document. It appears in the browser address (`#/map/<scope>`, `#/schemas/<id>`, `#/docs/<id>`), in `view` of the UI state, of `get_context` and of `focus_ui`, and in the export's `views` parameter. Layout canvases of the Architecture Map are `map:<scope>` (`mapCanvasKey`), and documents live in `docs/` in the data directory.
- Keys are contracts: renaming one breaks links, stored layouts and agents. Rename one only together with its term, and then everywhere at once.
- Schemas carry the term in every contract: the element kind `schema`, `schemaIds` on relations and flow steps, and over MCP `includeSchemas` and `schemaCount` in `get_model`, `schemaView` in `get_context`, and `schemas` wherever ids are resolved to names (`get_element` of an element, a relation or a flow step).
- Not view keys and unchanged: every stored id (also of schemas, so `archweave:element/<id>` links stay), the model collection `documents`, the item type `doc` in `archweave:doc/<id>` links, and the fields `docId` and `docSelection`.
- Code uses a key only to identify a view (`view === 'map'`) and never shows it. Visible text comes from `VIEWS` and `TERMS`.
- Everything else is named after the current term: types, components, functions, files, folders and CSS classes, for example `ViewKey`, `ArchitectureMap`, `projectMap`, `SchemasView` in `src/web/schemas/`, `DocsView` in `src/web/docs/`, `src/shared/docs/`, `.view-map`. The store calls the open view `view`.
- Everything about documents uses the short form: the key `docs`, `src/web/docs/`, `src/shared/docs/`, `DocsView`, `docs.css`, `docId`, `openDoc`, `DocBlock`.
- Adding or renaming a view: change `VIEWS` and `VIEW_KEYS`, and update this glossary, the guides and `docs/DESIGN.md` in the same change.

## Running It

- `npm run dev`: one process on port 4317 for the UI, the API and MCP. The server (`src/server/dev.ts`) restarts on server changes; the UI comes from `src/web` through Vite inside the server and updates in the browser.
- `npm run build && npm start`: the production build (`src/server/main.ts` bundled into `dist/`), the same as the Docker image runs. `main.ts` never imports Vite.
- `npm run check` before finishing a change: typecheck, tests and the production build.

## Development Conventions

- Prefer simple, maintainable, modular solutions.
- Only the current names and keys exist in the code. No compatibility code for former names (addresses, parameters, fields, stored keys), and no mentions of what something used to be called, in code, comments, tests or documentation. This version is a deliberate backwards compatibility break.
- The one exception is `scripts/migrate-data-dir.ts` (with the `migrate` script in `package.json` and `tests/migrate.test.ts`): a temporary migration that converts an old data directory once, run by hand before the new version starts. The server never calls it. It is technical debt and will be removed in a future version; do not extend it or call it from product code.
- No AI attribution, AI signatures, or `Co-Authored-By` trailers in commits, code, documentation, or pull requests

## Guidance for the Agents of ArchWeave Users

There are two levels, and they are kept apart. This file is for working on the ArchWeave codebase. The text below is what ArchWeave itself tells the coding agents of the people who use it; it is part of the product, because those agents reach ArchWeave only through MCP.

- `playbooks/*.md`: the procedure for a whole job (document an existing codebase, design a new system, build what is planned, plan and build a feature). One file per job, frontmatter plus body. This is the only place a procedure is written. The server serves them through `get_guide`, lists them in its instructions and offers them as MCP prompts; the web UI shows their `prompt` sentences.
- `src/server/guide.ts`: the reference guides (`modeling`, `diagrams`, `documents`) and the instructions router.
- `src/server/mcp.ts`: the tool descriptions.
- `plugins/archweave`: gets ArchWeave running in a repository, nothing else. Everything about working with ArchWeave comes from the server, so procedures are never copied into the plugin, the README or the UI.

Rules:

- A change that adds or alters a tool, a model field, a status, a view or a way of working updates this guidance in the same change. Ask: would an agent that reads only the playbooks and guides use the new thing correctly, and would it know when to?
- Each playbook stays short: phases with a clear end, budgets, checkpoints with the human, and the reason behind a rule. When one keeps being ignored, shorten the playbook rather than adding emphasis.
- `tests/playbooks.test.ts` fails when a playbook or guide names a tool or topic that no longer exists. It cannot notice a missing mention; that is the question above.
- After rewording a playbook, try it: give a fresh agent only the playbook's `prompt` sentence and a running instance on a scratch repository, and read what it built.
