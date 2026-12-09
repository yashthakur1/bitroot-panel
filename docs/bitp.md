# bitp — make an app live from a bitpanel.json file

`bitp` is the BitPanel command line. It is for you, for CI, and for an AI agent
that runs on the server. The panel does the real work. It checks the token,
records who owns each app, writes every change to the log, and asks a person
before risky changes.

## Start

```sh
bitp login                 # paste a token from the panel: Activity → Tokens
cd ~/hetz-coding-projects/my-app
bitp init                  # writes bitpanel.json
git add -A && git commit -m "Add bitpanel.json"
bitp up --plan             # shows what will change
bitp up                    # makes it live
```

## From a laptop

`bitp` is in the `bitpanel` npm package. The laptop reaches the panel over
Tailscale; the panel's port is not open to the internet.

```sh
npm install -g bitpanel
bitp login --url http://my-server:3210   # your Tailscale name for the server
cd my-app && bitp init
git add -A && git commit -m "Add bitpanel.json" && git push
bitp up
```

On a laptop, `"source": "."` means the repo's `origin` remote, because the
server cannot read your disk. `bitp up` refuses a commit that is not pushed. For a
private GitHub repo:

```sh
bitp deploy-key                 # prints the server's key for this app
# GitHub → the repo → Settings → Deploy keys → Add (read-only)
```

and set `"deployKey": true` in bitpanel.json; bitp then clones over ssh.

Use a token made for you (panel → Activity → Tokens). Agent tokens are for
agents that run on the server.

## bitpanel.json

```json
{
  "name": "my-app",
  "type": "service",
  "source": ".",
  "build": "npm run build",
  "start": "npm start",
  "port": "auto",
  "public": false,
  "releases": true,
  "env": { "NODE_ENV": "production" },
  "secrets": ["DATABASE_URL", "STRIPE_KEY"]
}
```

| Field | Meaning |
|---|---|
| `name` | Lowercase letters, digits and dashes, up to 32. |
| `source` | `"."` is this git repo. A local repo must be inside `~/hetz-coding-projects`. A git URL also works. |
| `build`, `start`, `root` | Build command, start command, and the app's folder inside the repo. |
| `port` | `"auto"` picks a free port from 3700 up. |
| `public` | `true` adds a public address through the tunnel. `false` keeps it on Tailscale only. |
| `releases` | Zero-downtime deploys that keep old builds for rollback. |
| `env` | Values that are safe to commit to git. |
| `secrets` | Names only. Set each value with `bitp env set NAME`. |
| `deployKey` | `true` to clone a private repo over ssh with the app's own deploy key (`bitp deploy-key`). |
| `databases` | Short names, for example `["main"]`. bitp makes the PostgreSQL database `<app>_<name>` and puts its connection string in `DATABASE_URL` (for `main`) or `<NAME>_DATABASE_URL`. |
| `domains` | Your own hostnames, for example `["shop.example.com"]`. On a box with a Cloudflare tunnel, bitp adds an ingress rule and a proxied CNAME to the tunnel (the CNAME only when the panel's `CF_DNS_TOKEN` or `CF_API_TOKEN` can edit that zone; it never changes a record it did not make). Otherwise it serves them on the public IP with Traefik and the plan shows the A record. `BITPANEL_DOMAIN_ROUTE=ip` or `tunnel` forces one way. |

bitp never deletes a database or a domain. Taking one out of the file leaves it
where it is; a person removes it in the panel. A database that exists already,
but that bitp did not make for this app, is not taken over.

## Static sites

```json
{
  "name": "docs",
  "type": "static",
  "source": ".",
  "build": "npm run build",
  "out": "dist",
  "public": false,
  "domains": []
}
```

`build` is `npm run <script>`, or `""` with `"out": "."` for plain files. A
static site always keeps its last builds, so `bitp rollback` works. It has no
start command, env, secrets or databases.

## Rules

- `bitp up` deploys the commit you are on. It refuses uncommitted changes, so every
  release is one commit.
- Secret values come from stdin (`echo "value" | bitp env set KEY`), never from a
  command line. `bitp env list` shows names only.
- An app belongs to whoever created it with `bitp`. A person can change the owner
  with `bitp adopt <app> <owner>`.
- An agent works freely on its own apps. A change to any other app waits for a
  person to approve it in TeamLife or on the panel's Activity page. One approval
  covers exactly one plan. If the plan changes, `bitp up` asks again.
- `bitp rollback` follows the same rule. `bitp remove` by an agent always waits for a
  person, even for the agent's own app.
- `bitp env unset` starts the app again from nothing, so the removed key is gone
  from the running process too.

## Commands

| Command | What it does |
|---|---|
| `bitp up [--plan]` | Make the server match bitpanel.json, or only show the plan |
| `bitp status [app]` | One app, or every app with its owner |
| `bitp logs [app] [--lines N]` | Recent logs |
| `bitp env list / set KEY / unset KEY` | Environment values |
| `bitp history [app]` | Who changed what |
| `bitp releases [app]` | Kept releases, newest first |
| `bitp rollback [app] [id]` | Serve the release before the live one, or the one named |
| `bitp remove <app>` | Take an app off the server. Files move to `~/apps/.removed/`; databases stay |
| `bitp whoami` | Who the token acts as |
| `bitp deploy-key [app]` | The server's ssh key for a private repo |

Add `--json` for output that scripts and agents can read. Exit codes: 0 ok,
1 failed, 2 usage, 3 not approved, 4 blocked, 5 token problem.
