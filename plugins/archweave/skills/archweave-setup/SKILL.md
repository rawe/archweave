---
name: archweave-setup
description: "Sets up ArchWeave in the current repository: runs it with Docker Compose beside the code and connects the coding agent to its MCP server. Use when the user wants to install, start or connect ArchWeave, or when the ArchWeave MCP tools are not available yet."
---

# Set up ArchWeave

ArchWeave is an architecture workspace that runs beside a repository: the user works in the
browser, the agent through MCP, and both edit the same model, stored as JSON in
`.archweave/` inside the repository. This skill runs it with Docker Compose in the user's
current repository and connects the agent to it.

Work in the root of the repository, and run every command below from there. Two templates
ship with this skill: `templates/docker-compose.yml` and `templates/mcp.json`. Use no
environment variables beyond the ones in the compose template; the full list is in the
ArchWeave README (https://github.com/rawe/archweave#configuration).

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
   ArchWeave was set up here before and is only stopped: keep that file, take its port,
   and continue with step 4 using that file. If `docker-compose.archweave.yml` is among
   the matches, it is the one.

## 2. Pick the port

The default is 4317. Check that nothing listens there:

```sh
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:4317/
```

`000` means the port is free. Anything else means it is taken, for example by ArchWeave
for another repository (step 1 shows which): pick the next free port the same way, such as
4318.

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
`"127.0.0.1:4318:4317"`. The second number is the port inside the container and stays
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
The compose file and `.mcp.json` hold no secrets and can be committed too.

## 6. Connect the agent

The MCP server is at `http://localhost:<port>/mcp` (Streamable HTTP). Register it for the
agent in use, under the name `archweave`:

- **Claude Code**: the project's `.mcp.json`. Read `templates/mcp.json` and set the port in
  its URL. If `.mcp.json` already exists, merge the `archweave` entry into its
  `mcpServers` and keep every other server; if it already has an `archweave` entry, update
  its URL.
- **Codex**: `codex mcp add archweave --url http://localhost:<port>/mcp`. This goes into
  Codex's user configuration, not the project. If `codex mcp get archweave` already shows a
  different URL (ArchWeave for another repository), ask the user before replacing it.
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
