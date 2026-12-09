## Project Overview

**ArchWeave** is a lightweight, self-hosted, AI-native web application for collaboratively modeling, visualizing, and documenting software architectures.

It runs alongside an existing codebase via Docker Compose, with persistent data stored in a mounted, Git-trackable directory.

## Core Concepts

- **Human-Agent Collaboration:** Developers and coding agents work together on the same architecture.
- **Visual Modeling:** Interactive, editable diagrams for infrastructure, software components, services, APIs, data flows, AI agents, and data structures (JSON/XML).
- **Bidirectional MCP Integration:** Coding agents can read and modify architecture models. The MCP server also exposes the user's current UI selection and context.
- **Codebase Awareness:** Coding agents analyze repository code and reflect its architecture in ArchWeave. Architecture models can also provide context back to agents.
- **Native Data Model:** Architecture is persisted in ArchWeave's own structured format, independent of diagram rendering.
- **Export:** Configurable exports for diagrams and architecture documentation.

## Technical Context

- Web application with integrated MCP server.
- Lightweight, Docker-based, repository-local deployment.
- File-based persistence without mandatory external infrastructure.
- Shared architecture model accessible through both UI and MCP.

## Development Conventions

- Prefer simple, maintainable, modular solutions.
- No AI attribution, AI signatures, or `Co-Authored-By` trailers in commits, code, documentation, or pull requests

## Guidance for the Agents of ArchWeave Users

There are two levels, and they are kept apart. This file is for working on the ArchWeave codebase. The text below is what ArchWeave itself tells the coding agents of the people who use it; it is part of the product, because those agents reach ArchWeave only through MCP.

- `playbooks/*.md`: the procedure for a whole job (document an existing codebase, design a new system, build what is planned, plan and build a feature). One file per job, frontmatter plus body. This is the only place a procedure is written. The server serves them through `get_guide`, lists them in its instructions and offers them as MCP prompts; the web UI shows their `prompt` sentences.
- `src/server/guide.ts`: the reference guides (`modeling`, `diagrams`, `documents`) and the instructions router.
- `src/server/mcp.ts`: the tool descriptions.
- `plugins/archweave`: gets ArchWeave running in a repository, nothing else. Everything about working with ArchWeave comes from the server, so procedures are never copied into the plugin, the README or the UI.

Rules:

- A change that adds or alters a tool, a model field, a status, a perspective or a way of working updates this guidance in the same change. Ask: would an agent that reads only the playbooks and guides use the new thing correctly, and would it know when to?
- Each playbook stays short: phases with a clear end, budgets, checkpoints with the human, and the reason behind a rule. When one keeps being ignored, shorten the playbook rather than adding emphasis.
- `tests/playbooks.test.ts` fails when a playbook or guide names a tool or topic that no longer exists. It cannot notice a missing mention; that is the question above.
- After rewording a playbook, try it: give a fresh agent only the playbook's `prompt` sentence and a running instance on a scratch repository, and read what it built.
