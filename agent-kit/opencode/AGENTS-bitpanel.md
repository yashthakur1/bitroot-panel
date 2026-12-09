
# Going live

This server runs BitPanel. To deploy, restart, set env values, or read the logs
or status of an app, use `bitp` and follow the `bitpanel` skill.

1. Do not use `pm2`, `project`, `nginx`, `cloudflared`, `docker`, `systemctl` or `sudo`.
   They are blocked. If `bitp` cannot do something, tell the user. Do not look for another way.
2. Secret values go in only through stdin: `printf '%s' "$VALUE" | bitp env set KEY`.
   Never put them in a file, in git, in a command line, or in your reply.
3. Commit before `bitp up`. Show the user `bitp up --plan` first.
4. When `bitp` waits for approval, tell the user. When a person rejects it, stop.
