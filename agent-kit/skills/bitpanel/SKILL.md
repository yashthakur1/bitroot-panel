---
name: bitpanel
description: Make a project live on this server, or change, check, or debug an app that is already live. Use bp for every deploy, restart, environment value, log, or status check. Use it when the user says deploy, go live, publish, put it online, restart, logs, env, or secret.
---

# Going live with bp

This server runs BitPanel. `bp` is the only way you change what runs on it.
The panel checks every `bp` command, records it, and asks a person when needed.

## Rules

1. Use `bp` for everything that runs on the server. Do not use `pm2`, `project`,
   `nginx`, `cloudflared`, `docker`, `systemctl` or `sudo`. They are blocked.
2. Do not read or change `~/apps`, `~/apps-enterprise`, `~/bin`, `~/.pm2`,
   `~/.cloudflared`, `~/.config/bitroot-panel` or `~/.config/bitpanel`.
   They belong to the panel and to live services.
3. Never put a secret value in a file, in git, in a command line, or in your reply.
   Secrets go in through stdin with `bp env set`.
4. Every deploy is one git commit. Commit first, then `bp up`.
5. Before `bp up`, run `bp up --plan` and tell the user what will change.

## Make a project live

Work in the project folder, `~/hetz-coding-projects/<name>`.

```sh
bp init                     # writes bitpanel.json; check build and start
git add -A && git commit -m "Add bitpanel.json"
bp up --plan                # read the plan to the user
bp up                       # does the plan
bp status                   # check that it is online
```

`bitpanel.json` fields: `name`, `source` (".") , `build`, `start`, `root`,
`port` ("auto"), `public` (false = Tailscale only), `releases` (true =
zero-downtime), `env` (values safe for git), `secrets` (names only).

Keep `"public": false` unless the user asks for a public address.

More fields:

- `"databases": ["main"]` makes a PostgreSQL database for the app and sets
  `DATABASE_URL` (other names: `<NAME>_DATABASE_URL`). Do not put that key in
  `env` or `secrets`. bp never deletes a database.
- `"domains": ["shop.example.com"]` adds the user's own domain. Only add one the
  user gave you. `bp up --plan` shows the DNS record. If it says "set by the
  panel", nothing else is needed; otherwise tell the user the record to add.
- A static site: `"type": "static"`, `"build": "npm run build"` and `"out": "dist"`
  (or `"build": ""` and `"out": "."` for plain files). No `start`, `env`,
  `secrets` or `databases`.

## Secrets

List the name in `secrets` in bitpanel.json. Then ask the user for the value,
or for where it is. Send it on stdin:

```sh
printf '%s' "$VALUE" | bp env set API_KEY
bp env list                 # names only, never values
bp env unset OLD_KEY
```

Do not echo the value or write it to a file to pass it along.

## Check and debug

```sh
bp status [app]             # one app, or all apps with their owners
bp logs [app] --lines 100
bp history [app]            # who changed what
bp whoami
bp releases [app]           # kept releases (needs "releases": true, or a static site)
bp rollback [app] [id]      # serve the release before the live one
bp remove <app>             # always waits for a person to approve
```

When a deploy breaks a live app, run `bp rollback` first, then fix the code.

Add `--json` when you need to read the result.

## Exit codes

| Code | Meaning | What to do |
|---|---|---|
| 0 | Done | Report the result. |
| 1 | Failed | Read the output. Fix the code, commit, and run `bp up` again. |
| 2 | Wrong usage | Fix the command. |
| 3 | A person said no | Stop. Tell the user. Do not try another way. |
| 4 | Blocked | Read the reason (for example uncommitted changes, or the app comes from another source). Fix it or ask the user. |
| 5 | Token problem | Stop and tell the user. Do not run `bp login`. |

## Approvals

You can change apps that you created with `bp` freely. A change to any other app
waits for a person to approve it on their phone, in TeamLife. While `bp` waits,
it prints the request. Tell the user that it waits for approval. Do not try to
reach the app another way. If the request is rejected or expires, stop.
