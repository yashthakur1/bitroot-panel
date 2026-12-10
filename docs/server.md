# BitPanel Server

BitPanel on a Linux machine: a VPS, a home server, an old laptop. Debian or
Ubuntu, with sudo. This is the setup for production apps.

**The guide, formatted:** https://yashthakur1.github.io/bitroot-panel/server.html

## Set up

```bash
npx bitpanel install
```

Run it as your normal user, not root. It installs into `$HOME` and uses `sudo`
only where a package needs it. Running it again updates; it never duplicates.
Read it first if you like: `npx bitpanel url | xargs curl -fsSL | less`.

It ends with a URL and a generated password. Open the URL; the setup wizard
collects the rest (Tailscale, the Cloudflare tunnel, domains, storage).

## What you get

| | |
|---|---|
| Apps | services (Node, Next.js, Laravel, Python, Go…) under pm2, static sites under nginx, zero-downtime releases |
| Data | PostgreSQL, PocketBase, S3-compatible storage (Garage) |
| Reach | private over Tailscale; public through a Cloudflare tunnel, with no open ports |
| Custom domains | through the tunnel; the panel adds the DNS record |
| Agents | `bitp`, tokens, owners, phone approvals, an agent in its own Linux user |

## Where things live

```
/srv/bitpanel/{apps,releases,sites,removed}   your apps (new installs)
~/apps/                                       the panel and system services
```

See [layout.md](layout.md). A server installed before this layout existed moves
with `bitpanel-layout migrate`, one app at a time, with no downtime for apps that
use releases.

## Update

```bash
npx bitpanel update
```

## Reach it

The panel listens on port 3210. From another machine, use the server's
Tailscale name (`http://<host>:3210`) or the address the wizard publishes behind
Cloudflare Access. Keep port 3210 closed to the internet.
