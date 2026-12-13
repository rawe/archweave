---
name: archweave-setup
description: "Sets up ArchWeave in the current repository: runs it with Docker Compose beside the code and connects the coding agent to its MCP server. Use when the user wants to install, start or connect ArchWeave, or when the ArchWeave MCP tools are not available yet."
---

# Set up ArchWeave

ArchWeave is an architecture workspace that runs beside a repository: the user works in the
browser, the agent through MCP, and both edit the same model, stored as JSON in
`.archweave/` inside the repository. This skill runs it with Docker Compose in the user's
current repository and connects the agent to it.

Work in the root of the repository, and run every command below from there. Three templates
ship with this skill: `templates/docker-compose.yml`, `templates/mcp.json` and
`templates/codex-config.toml`. Use no environment variables beyond the ones in the compose
template; the full list is in the ArchWeave README
(https://github.com/rawe/archweave#configuration).

## 1. Check Docker and what already runs

1. `docker compose version` must print a version. If it fails, Docker is missing or not
   running: ask the user to install or start Docker (Docker Desktop on macOS and Windows,
   Docker Engine on Linux). Without Docker, ArchWeave also runs from source with Node 22 or
   newer; see "Run it with Node" in the README.
2. List the ArchWeave containers on this machine, with their ports and the directory each
   was started from:

   ```sh
   docker ps --filter label=com.docker.compose.service=archweave --format '{{.Ports}}  {{.Label "com.docker.compose.project.working_dir"}}'
   ```

   If one was started from this repository, ArchWeave already runs here. Take its host
   port (in `127.0.0.1:4317->4317/tcp` it is the first `4317`), confirm with
   `curl -s http://localhost:<port>/api/health` (it answers `{"status":"ok",...}`), and
   go straight to step 6.
3. If the repository already has a compose file that uses `ghcr.io/rawe/archweave`
   (`find . -maxdepth 1 -name '*compose*.y*ml' -exec grep -l rawe/archweave {} +`),
   ArchWeave was set up here before and is only stopped: keep that file, check its port in
   step 2, and then continue with step 4 using that file. If
   `docker-compose.archweave.yml` is among the matches, it is the one.

## 2. Pick the port

The port is a setting of the project, not of this machine: it is written into the compose
file, `.mcp.json` and `.codex/config.toml`, which are committed, so everyone who clones the
repository uses the same port. Choose it so that it rarely collides with other projects.

- **The repository already has an ArchWeave compose file (step 1.3):** keep its port. If
  something else listens there (check as below), do not change the committed port on your
  own. Tell the user what holds it (step 1 lists the ArchWeave containers and the
  directories they were started from) and ask whether to stop that, or to change the port
  for the whole project in all three files.
- **New setup:** derive the port from the repository's directory name, so that the same
  repository gets the same port on every machine and different repositories rarely share
  one. The result lies between 4320 and 4399:

  ```sh
  name=$(basename "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" | tr '[:upper:]' '[:lower:]')
  echo $(( 4320 + $(printf '%s' "$name" | cksum | cut -d' ' -f1) % 80 ))
  ```

  Check that nothing listens there:

  ```sh
  curl -s -o /dev/null -w '%{http_code}\n' http://localhost:<port>/
  ```

  `000` means the port is free. Anything else means it is taken: take the next port up
  (after 4399 continue at 4320) and check again.

## 3. Write the compose file

Read `templates/docker-compose.yml`. Docker reads `compose.yaml`, `compose.yml`,
`docker-compose.yaml` and `docker-compose.yml` by default:

- If the repository has none of them, write the template as `docker-compose.yml`.
- If it has one, write `docker-compose.archweave.yml` instead and never change the user's
  own compose file without asking. Give it its own Compose project: add
  `name: <directory>-archweave` as the first line, with the repository's directory name in
  lowercase. Otherwise it shares the project with the user's services, and their
  `docker compose` commands warn about ArchWeave as an orphan or remove it. In the comment
  at the top, change the start command to
  `docker compose -f docker-compose.archweave.yml up -d`.

If you picked a port other than 4317, change only the host side of the port mapping:
`"127.0.0.1:4359:4317"`. The second number is the port inside the container and stays
4317. Change the URL in the comment at the top of the file to match. Everything else
(browser URL, MCP URL) uses the host port.

On Linux only (`uname -s` prints `Linux`): the container writes `.archweave/` as user
`1000`. If `id -u` is not `1000`, uncomment the `user:` line and put in the user's ids
from `id -u` and `id -g`, for example `user: "1001:1001"`. Otherwise ArchWeave cannot write
to the repository. macOS and Windows need nothing.

## 4. Start it

Name the compose file from step 1 or step 3 in every `docker compose` command. Without
`-f`, Docker picks the repository's default compose file, which may be the user's own.

```sh
docker compose -f <compose-file> up -d archweave
```

The first start pulls the image. Then wait until it answers:

```sh
for i in $(seq 30); do curl -sf http://localhost:<port>/api/health && break; sleep 2; done
```

If it never answers, read `docker compose -f <compose-file> logs archweave`. A model with
broken references stops the server at startup with a list of the problems.

## 5. Tell the user about `.archweave/`

On its first start ArchWeave creates `.archweave/` in the repository. It holds the model
and the diagrams and should be committed; its own `.gitignore` keeps the runtime state out.
The compose file, `.mcp.json` and `.codex/config.toml` hold no secrets and should be
committed together: they share the project's port.

## 6. Connect the agent

The MCP server is at `http://localhost:<port>/mcp` (Streamable HTTP). Register it for the
agent in use, under the name `archweave`, always in the project and never in the user's
global configuration: each repository has its own ArchWeave on its own port, and a global
entry would send the agent to the wrong repository's model from every other project.

- **Claude Code**: the project's `.mcp.json`. Read `templates/mcp.json` and set the port in
  its URL. If `.mcp.json` already exists, merge the `archweave` entry into its
  `mcpServers` and keep every other server; if it already has an `archweave` entry, update
  its URL.
- **Codex**: the project's `.codex/config.toml`. Read `templates/codex-config.toml` and set
  the port in its URL. If the file already exists, add or update only the
  `[mcp_servers.archweave]` table and keep everything else. Do not use `codex mcp add`: it
  writes to the user's global `~/.codex/config.toml`. Codex reads a project's
  `.codex/config.toml` only when the project is trusted; tell the user to trust it if Codex
  has not asked yet.
- **Any other client**: give the user this entry for the client's MCP configuration:

  ```json
  { "mcpServers": { "archweave": { "type": "http", "url": "http://localhost:4317/mcp" } } }
  ```

Tell the user that the tools usually appear only after the agent session is restarted or
the server is reconnected (in Claude Code: `/mcp`, and approve the project server when
asked).

## 7. Hand over

Give the user the browser URL, `http://localhost:<port>`. Nothing else needs installing:
once the server is connected, it tells the agent how to do each job. Offer the four things
to ask for next:

- "Help me document this codebase in ArchWeave."
- "Help me design a new system in ArchWeave."
- "Build what is planned in ArchWeave."
- "Help me plan a new feature in ArchWeave."
