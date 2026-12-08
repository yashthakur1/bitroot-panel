
# Going live

This server runs BitPanel. To deploy, restart, set env values, or read the logs
or status of an app, use `bp` and follow the `bitpanel` skill.

1. Do not use `pm2`, `project`, `nginx`, `cloudflared`, `docker`, `systemctl` or `sudo`.
   They are blocked. If `bp` cannot do something, tell the user. Do not look for another way.
2. Secret values go in only through stdin: `printf '%s' "$VALUE" | bp env set KEY`.
   Never put them in a file, in git, in a command line, or in your reply.
3. Commit before `bp up`. Show the user `bp up --plan` first.
4. When `bp` waits for approval, tell the user. When a person rejects it, stop.
