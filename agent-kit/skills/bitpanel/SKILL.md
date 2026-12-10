---
name: bitpanel
description: Make a project live on this server, or change, check, or debug an app that is already live. Use bitp for every deploy, restart, environment value, log, or status check. Use it when the user says deploy, go live, publish, put it online, restart, logs, env, or secret.
---

# Going live with bitp

This server runs BitPanel. `bitp` is the only way you change what runs on it.
The panel checks every `bitp` command, records it, and asks a person when needed.

## Rules

1. Use `bitp` for everything that runs on the server. Do not use `pm2`, `project`,
   `nginx`, `cloudflared`, `docker`, `systemctl` or `sudo`. They are blocked.
2. Do not read or change `/srv/bitpanel`, `~/apps`, `~/apps-enterprise`, `~/bin`, `~/.pm2`,
   `~/.cloudflared`, `~/.config/bitroot-panel` or `~/.config/bitpanel`.
   They belong to the panel and to live services.
3. Never put a secret value in a file, in git, in a command line, or in your reply.
   Secrets go in through stdin with `bitp env set`.
4. Every deploy is one git commit. Commit first, then `bitp up`.
5. Before `bitp up`, run `bitp up --plan` and tell the user what will change.

## Make a project live

Work in the project folder, `~/hetz-coding-projects/<name>`.

```sh
bitp init                     # writes bitpanel.json; check build and start
git add -A && git commit -m "Add bitpanel.json"
bitp up --plan                # read the plan to the user
bitp up                       # does the plan
bitp status                   # check that it is online
```

`bitpanel.json` fields: `name`, `source` (".") , `build`, `start`, `root`,
`port` ("auto"), `public` (false = Tailscale only), `releases` (true =
zero-downtime), `env` (values safe for git), `secrets` (names only).

Keep `"public": false` unless the user asks for a public address.

More fields:

- `"databases": ["main"]` makes a PostgreSQL database for the app and sets
  `DATABASE_URL` (other names: `<NAME>_DATABASE_URL`). Do not put that key in
  `env` or `secrets`. bitp never deletes a database.
- `"domains": ["shop.example.com"]` adds the user's own domain. Only add one the
  user gave you. `bitp up --plan` shows the DNS record. If it says "set by the
  panel", nothing else is needed; otherwise tell the user the record to add.
- A static site: `"type": "static"`, `"build": "npm run build"` and `"out": "dist"`
  (or `"build": ""` and `"out": "."` for plain files). No `start`, `env`,
  `secrets` or `databases`.

## Secrets

List the name in `secrets` in bitpanel.json. Then ask the user for the value,
or for where it is. Send it on stdin:

```sh
printf '%s' "$VALUE" | bitp env set API_KEY
bitp env list                 # names only, never values
bitp env unset OLD_KEY
```

Do not echo the value or write it to a file to pass it along.

## Check and debug

```sh
bitp status [app]             # one app, or all apps with their owners
bitp logs [app] --lines 100
bitp history [app]            # who changed what
bitp whoami
bitp releases [app]           # kept releases (needs "releases": true, or a static site)
bitp rollback [app] [id]      # serve the release before the live one
bitp remove <app>             # always waits for a person to approve
```

When a deploy breaks a live app, run `bitp rollback` first, then fix the code.

Add `--json` when you need to read the result.

## Exit codes

| Code | Meaning | What to do |
|---|---|---|
| 0 | Done | Report the result. |
| 1 | Failed | Read the output. Fix the code, commit, and run `bitp up` again. |
| 2 | Wrong usage | Fix the command. |
| 3 | A person said no | Stop. Tell the user. Do not try another way. |
| 4 | Blocked | Read the reason (for example uncommitted changes, or the app comes from another source). Fix it or ask the user. |
| 5 | Token problem | Stop and tell the user. Do not run `bitp login`. |

## Approvals

You can change apps that you created with `bitp` freely. A change to any other app
waits for a person to approve it on their phone, in TeamLife. While `bitp` waits,
it prints the request. Tell the user that it waits for approval. Do not try to
reach the app another way. If the request is rejected or expires, stop.
