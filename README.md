# ArchWeave

A shared architecture workspace for a developer and a coding agent. The developer works in the browser, the agent works through MCP, and both edit the same architecture model of the repository they are in: elements, relations, schemas and flows, each linked to the code that implements it.

The browser shows this architecture content in seven views: the **Architecture Map** (a zoomable map of the components and their relations), **Requirements**, **Decisions**, **Schemas** (definitions of fields, types and references: the shape of data, never the data itself), **Flows**, **Diagrams** and **Documents**.

Beside the model there are diagrams: freeform drawings of boxes, groups, notes and arrows that you or the agent draw to explain one idea. A shape can link to a model element and then shows its live name; the drawing itself never changes the model. Diagrams export as SVG and PNG.

Requirements describe what must hold across the project or for specific elements. Proposed requirements are under discussion. Accepted requirements are binding, even when implementation is still pending. Decisions capture open questions, assumptions and settled choices. Each requirement can link to the decisions it motivated.

Documents can show selected requirements and decisions or live lists that update as records match a filter. ArchWeave stores the model, layout, diagrams and documents as plain JSON in `.archweave/`, so you can version and review them like code.

## Quick start

ArchWeave ships as a ready-made image for Intel and Apple Silicon. Nothing to build.

1. Copy [`docker-compose.yml`](docker-compose.yml) into the root of the repository you want to model.
2. Run `docker compose up -d` there.
3. Open <http://localhost:4317> and connect your coding agent (see below).

ArchWeave stores the model in `.archweave/` inside your repository; commit it.

### Or let your agent set it up

This repository is also a plugin marketplace for Claude Code and OpenAI Codex. The plugin has one skill, `archweave-setup`, which does the steps above in the repository you are in (it picks a port for the repository, writes the compose file, starts ArchWeave and registers the MCP server in the repository's configuration) and then tells you what to ask for next.

```sh
# Claude Code
/plugin marketplace add rawe/archweave
/plugin install archweave@archweave-marketplace

# OpenAI Codex
codex plugin marketplace add rawe/archweave
codex plugin add archweave@archweave-marketplace
```

Then say "Set up ArchWeave in this repository." The plugin only installs: everything about working with ArchWeave comes from the server itself over MCP, so it always matches the version you run. See [`plugins/archweave`](plugins/archweave).

### Running on Linux

The container writes `.archweave/` as user `1000`. On macOS and Windows, Docker Desktop maps file ownership to your user, so nothing to do. On Linux, check `id -u`: if it is not `1000`, uncomment the `user:` line in `docker-compose.yml` and put in your ids from `id -u` and `id -g`. Otherwise ArchWeave cannot write to your repository.

## Run it with Node

Node 22 or newer.

```sh
npm install
npm run build
ARCHWEAVE_REPO_DIR=/path/to/your/repo npm start
```

During development, `npm run dev` runs one process on <http://localhost:4317>: the server restarts when its code changes, and the UI is served from `src/web` by Vite inside the server and updates in the browser on change. `npm run check` runs the typecheck, the tests and the production build.

## Connect your coding agent

ArchWeave serves MCP over Streamable HTTP at `/mcp`:

```json
{ "mcpServers": { "archweave": { "type": "http", "url": "http://localhost:4317/mcp" } } }
```

For Claude Code: `claude mcp add --scope project --transport http archweave http://localhost:4317/mcp`.

For Codex, add to `.codex/config.toml` in the repository:

```toml
[mcp_servers.archweave]
url = "http://localhost:4317/mcp"
```

Four things to ask your agent for, each backed by a playbook, a procedure the server hands the agent for the whole job:

- Document an existing codebase: "Help me document this codebase in ArchWeave."
- Design a new system: "Help me design a new system in ArchWeave."
- Build what is planned: "Build what is planned in ArchWeave."
- Plan and build a feature: "Help me plan a new feature in ArchWeave."

The playbooks live in [`playbooks/`](playbooks). The agent reads them, and the modeling, diagrams and documents guides, with the `get_guide` tool; the server's MCP instructions tell it when. Clients that show MCP prompts (Claude Code, Gemini CLI, opencode) also offer each playbook as a slash command, for example `/mcp__archweave__document-codebase` in Claude Code.

The MCP tools are `get_guide`, `get_context` (what you are looking at and have selected), `get_model`, `get_element`, `get_document`, `list_requirements`, `list_decisions`, `search`, `find_by_code`, `apply_changes`, `check_code_links`, `get_changes`, `focus_ui`, `render_diagram`, `export`, `publish_documents`.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `ARCHWEAVE_REPO_DIR` | current directory | The repository being modeled. Read only. |
| `ARCHWEAVE_DATA_DIR` | `<repo>/.archweave` | Model storage. Relative paths are resolved against the repository. |
| `ARCHWEAVE_HOST_REPO_PATH` | unset | Absolute path of the repository on the host, for "open in editor" links when running in Docker. |
| `PORT` / `HOST` | `4317` / `127.0.0.1` | Listen address. The Docker image sets `HOST=0.0.0.0`. |
| `ARCHWEAVE_ALLOWED_HOSTS` | unset | Comma-separated extra hostnames accepted in the `Host` and `Origin` headers. Localhost names and `HOST` are always accepted. |
| `ARCHWEAVE_WEB_DIR` | `dist/web` | Directory of the built web UI. |

Requests whose `Host` or `Origin` header names another host (or an opaque `null` origin) are refused, which protects the API and MCP endpoint against DNS rebinding and cross-site requests. Requests that change data and carry a body must send `Content-Type: application/json`. If you reach ArchWeave under another name (a LAN address, a container name), add it to `ARCHWEAVE_ALLOWED_HOSTS`.

## Data directory

```
.archweave/
  model.json      elements, relations, flows, requirements and decisions sorted by id with defaults omitted
  layout.json     positions on the Architecture Map canvases
  diagrams/       one file per diagram, named after its id
  docs/           one file per document, named after its id
  .gitignore      ignores state/
  state/
    journal.jsonl activity journal (last 500 entries)
```

Commit `model.json`, `layout.json`, `diagrams/` and `docs/`. ArchWeave watches these files and reloads what changed on disk, for example after `git checkout` or `git pull`. A damaged diagram file is repaired or skipped with a log line and never stops the server. A model with broken references (unknown ids, containment cycles, schema references to elements that are not schemas) is refused: at startup the server exits with a list of the problems, and a reload that would bring one in is ignored and logged.

### Breaking change: vocabulary and data format

This version breaks backwards compatibility. Views, element kinds and stored keys follow a new vocabulary, and ArchWeave reads only the current format. It does not convert older data itself: not at startup, and not in the Docker image.

A data directory written by an earlier version must be converted once, before the new version starts, from a checkout of this repository:

```sh
npm run migrate -- /path/to/.archweave --dry-run   # show what would change
npm run migrate -- /path/to/.archweave             # convert
```

The migration script is temporary and will be removed in a future version.

## Development

```sh
npm test           # vitest: store, persistence, repository access, export, REST and MCP end to end
npm run typecheck
```

The design and the behavior contract are in [`docs/DESIGN.md`](docs/DESIGN.md); the data contract is [`src/shared/model.ts`](src/shared/model.ts).

### Releasing

Set the new version in `package.json` and `package-lock.json` (`npm version x.y.z --no-git-tag-version`), in both plugin manifests under `plugins/archweave` and in `.claude-plugin/marketplace.json`; a test fails when they differ. Then push a semantic version tag; GitHub Actions builds the image for amd64 and arm64 and pushes it to GHCR:

```sh
git tag v0.1.0 && git push origin v0.1.0
```

Final versions also get `latest`; pre-releases (`v0.2.0-beta.1`) do not. `make release VERSION=0.1.0` builds the same image locally.
