# bp — make an app live from a bitpanel.json file

`bp` is the BitPanel command line. It is for you, for CI, and for an AI agent
that runs on the server. The panel does the real work. It checks the token,
records who owns each app, writes every change to the log, and asks a person
before risky changes.

## Start

```sh
bp login                 # paste a token from the panel: Activity → Tokens
cd ~/hetz-coding-projects/my-app
bp init                  # writes bitpanel.json
git add -A && git commit -m "Add bitpanel.json"
bp up --plan             # shows what will change
bp up                    # makes it live
```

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
| `secrets` | Names only. Set each value with `bp env set NAME`. |
| `databases` | Short names, for example `["main"]`. bp makes the PostgreSQL database `<app>_<name>` and puts its connection string in `DATABASE_URL` (for `main`) or `<NAME>_DATABASE_URL`. |
| `domains` | Your own hostnames, for example `["shop.example.com"]`. bp adds them and serves them with a certificate when their DNS points here; the plan shows the A record. |

bp never deletes a database or a domain. Taking one out of the file leaves it
where it is; a person removes it in the panel. A database that exists already,
but that bp did not make for this app, is not taken over.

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
static site always keeps its last builds, so `bp rollback` works. It has no
start command, env, secrets or databases.

## Rules

- `bp up` deploys the commit you are on. It refuses uncommitted changes, so every
  release is one commit.
- Secret values come from stdin (`echo "value" | bp env set KEY`), never from a
  command line. `bp env list` shows names only.
- An app belongs to whoever created it with `bp`. A person can change the owner
  with `bp adopt <app> <owner>`.
- An agent works freely on its own apps. A change to any other app waits for a
  person to approve it in TeamLife or on the panel's Activity page. One approval
  covers exactly one plan. If the plan changes, `bp up` asks again.
- `bp rollback` follows the same rule. `bp remove` by an agent always waits for a
  person, even for the agent's own app.
- `bp env unset` starts the app again from nothing, so the removed key is gone
  from the running process too.

## Commands

| Command | What it does |
|---|---|
| `bp up [--plan]` | Make the server match bitpanel.json, or only show the plan |
| `bp status [app]` | One app, or every app with its owner |
| `bp logs [app] [--lines N]` | Recent logs |
| `bp env list / set KEY / unset KEY` | Environment values |
| `bp history [app]` | Who changed what |
| `bp releases [app]` | Kept releases, newest first |
| `bp rollback [app] [id]` | Serve the release before the live one, or the one named |
| `bp remove <app>` | Take an app off the server. Files move to `~/apps/.removed/`; databases stay |
| `bp whoami` | Who the token acts as |

Add `--json` for output that scripts and agents can read. Exit codes: 0 ok,
1 failed, 2 usage, 3 not approved, 4 blocked, 5 token problem.
