# ArchWeave Plugin

A plugin for Claude Code and OpenAI Codex that gets [ArchWeave](../../README.md) running in a repository: it starts ArchWeave beside the code with Docker Compose and connects the coding agent to its MCP server.

## Why only one skill

The plugin gets ArchWeave running; everything about working with ArchWeave comes from the server over MCP. Once connected, the server's instructions route requests such as "help me document this codebase" to the matching playbook, its `get_guide` tool returns the procedures, and its MCP prompts appear as slash commands. These always match the running server version, so the plugin repeats none of them.

## Skill

- **archweave-setup**: checks Docker and what already runs, picks a free port, writes the compose file, starts ArchWeave and registers its MCP server for Claude Code, Codex or any other client.

## Installation

### Claude Code

```sh
/plugin marketplace add rawe/archweave
/plugin install archweave@archweave-marketplace
```

### OpenAI Codex

```sh
codex plugin marketplace add rawe/archweave
codex plugin add archweave@archweave-marketplace
```

## After installing

In the repository you want to model, ask the agent to set up ArchWeave (or name the `archweave-setup` skill). When it is done and the agent is reconnected, ask for one of the jobs the skill offers at its end; the [ArchWeave README](../../README.md#connect-your-coding-agent) lists them too.

## Templates

`skills/archweave-setup/templates/` holds `docker-compose.yml`, a byte-identical copy of the repository's root `docker-compose.yml`, `mcp.json`, the root `.mcp.json`, and `codex-config.toml`, the `[mcp_servers.archweave]` entry for a project's `.codex/config.toml`.
