# Where things live on a BitPanel server

Apps and the system are kept apart. Creating, deploying or removing an app
never touches the system services, and the system never lives inside an app's
folder.

```
/srv/bitpanel/                  apps (mode 750, the panel's user; agents cannot read it)
  apps/<name>/                  a service: its checkout and its .env
  releases/<name>/<id>          that service's zero-downtime releases (git worktrees)
    current -> <id>             the live one
  sites/<name>/                 a static site
    src/                        its checkout
    releases/<id>/              each build
    public -> releases/<id>     what nginx serves
  removed/<name>-<stamp>/       what `bitp remove` archived (files and releases)

/srv/hetz-coding-projects/      coding workspaces (the agent's own user and yours)

~/apps/                         system services only
  bitroot-panel/                the panel
  bitroot-panel-enterprise/     the enterprise panel
  postgres/  pocketbase/        data services
~/bin/                          the panel's scripts (project, static-site, tunnel-add, bitp, …)
~/.config/bitroot-panel/        panel state; paths.env says where apps live
~/etc/nginx/sites/              one vhost per static site / release-switched service
~/traefik/dynamic/              public routes (bp-route-*.yml) and custom domains
~/.cloudflared/config.yml       the tunnel's ingress list
```

`~/.config/bitroot-panel/paths.env` holds `BITPANEL_ROOT=/srv/bitpanel`. The
panel (src/lib/runner.ts) and every server script read it and use `$BP_APPS`,
`$BP_RELEASES`, `$BP_SITES` and `$BP_REMOVED`. Without the file, a box keeps the
original layout under `~/apps`.

## Moving an existing box

```sh
bitpanel-layout status
bitpanel-layout migrate yash-test        # one app first, if you like
bitpanel-layout migrate                  # the rest
```

Each app is moved (a rename on the same disk), its links and git worktrees
repaired, started again from the new path and checked. An app with zero-downtime
releases is switched over through nginx without a gap; others restart once.
If an app does not answer from the new path it is put back where it was. A
backup of the pm2 list, ecosystem.config.js and the nginx vhosts goes to
`~/.config/bitroot-panel/layout-backup-<stamp>/`.

## Public routes

A public app's hostname (`<name>.<DOMAIN_SUFFIX>`) is served through the Traefik
edge: cloudflared already sends `*.<DOMAIN_SUFFIX>` to Traefik's internal
entrypoint, so the panel only writes `~/traefik/dynamic/bp-route-<host>.yml` and
the DNS record. Nothing restarts, so creating or removing an app never drops the
other sites or the panel. The hostname is also listed in config.yml, which is
what the panel's pages read.
