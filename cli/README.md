# bitpanel

Two commands for **BitPanel** — a self-hosted deploy panel for a machine you own:

- `bitpanel` installs and updates the panel on the server.
- `bitp` makes apps live on it from a `bitpanel.json` file — from the server, or
  from your laptop over Tailscale.

```bash
npm install -g bitpanel
bitp login --url http://my-server:3210
cd my-app && bitp init && git add -A && git commit -m "Add bitpanel.json" && git push
bitp up
```

`bitp` has no dependencies. The panel checks every call: who owns each app, a log
of every change, and approval from a person before an AI agent changes an app it
did not create. Full guide:
[docs/bitp.md](https://github.com/yashthakur1/bitroot-panel/blob/main/docs/bitp.md).

## Installing the panel

Installer for **BitPanel** — a self-hosted deploy panel for a machine you own.
It runs Node apps and static sites, routes them through Cloudflare, serves
S3-compatible object storage, and keeps track of what every removal leaves
behind.

```bash
npx bitpanel install
```

Debian or Ubuntu. Installs Node, pm2, nginx, cloudflared and Garage, builds the
panel, registers it with systemd, and hands you a URL and a password. Re-running
upgrades rather than duplicating.

## What this package is

A front door, not the panel. The panel is a server — it wants pm2, nginx,
cloudflared and Garage running alongside it — and npm has no way to express
that. So this fetches `install.sh` and hands over.

The installer URL is pinned to the newest GitHub release, never the main branch.
To choose a release, set `BITPANEL_VERSION`, for example
`BITPANEL_VERSION=0.14.6 npx bitpanel@latest install`.

## Read it before you run it

It is a shell script that installs system packages and starts services. That
deserves a look first:

```bash
npx bitpanel url | xargs curl -fsSL | less
```

## Commands

| | |
|---|---|
| `bitpanel install` | download and run the installer |
| `bitpanel update` | move an existing install to the newest release |
| `bitpanel uninstall` | remove BitPanel; `--purge` removes your data too |
| `bitpanel url` | print the installer URL without running it |
| `bitpanel docs` | print the documentation link |
| `bitpanel --version` | print the version |

## After it finishes

The panel comes up on `:3210` and walks you through the rest in a browser —
domain, dashboard password, and Cloudflare credentials if you want public
routes. Nothing is invented for you and nothing phones home; every credential is
one you supply.

Storage, routing and IAM are each optional. The panel degrades to whatever is
configured.

## What it manages

| | |
|---|---|
| **Services** | Node apps under pm2, static sites under nginx, and the daemons underneath |
| **Storage** | S3-compatible buckets via [Garage](https://garagehq.deuxfleurs.fr/), with size limits, browser previews and presigned share links |
| **Routes** | Cloudflare Tunnel ingress and DNS, with an edge cache rule for published buckets |
| **PocketBase** | A shared database with per-project isolation and backups |
| **PostgreSQL** | One cluster (PostgreSQL 18, under pm2) with a database and owner per app, least-privilege read/write users, nightly `pg_dump` backups with an optional S3/R2 copy, restore-as-new, and a TCP route behind Cloudflare Access for Hyperdrive — no open ports |
| **Residue** | What a removal left behind — DNS records, files, keys — and a way to finish the job |

## Other platforms

Android/Termux needs a few steps a Debian installer cannot take, because Android
has no service manager and several upstream projects publish no `android-arm64`
binaries. See the [documentation][docs].

## Links

- [Documentation][docs]
- [Source](https://github.com/yashthakur1/bitroot-panel)

MIT

[docs]: https://yashthakur1.github.io/bitroot-panel/
