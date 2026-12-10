# BitPanel Phone Server

BitPanel on an Android phone, in Termux. A spare phone becomes a small, always-on
server for side projects, demos and agents. No root needed.

**The guide, formatted:** https://yashthakur1.github.io/bitroot-panel/phone-server.html

## Set up

1. Install **Termux**, **Termux:Boot** and **Termux:API** from F-Droid (not the
   Play Store version of Termux, which is out of date). Open Termux:Boot once.
2. In Termux:

   ```bash
   pkg install -y nodejs && npx bitpanel install
   ```

   The same command as on a server; on Termux it runs the phone installer
   (`install-phone.sh`): packages from `pkg`, the newest release, the panel's
   scripts, pm2, and a boot hook.
3. In Android settings, turn off battery optimisation for Termux.
4. Install the **Tailscale** app to reach the panel from your laptop.

It ends with `http://localhost:3210` and a generated password. The setup wizard
does the rest.

## What is different from a server

| | Phone Server | Server |
|---|---|---|
| Install | `npx bitpanel install` in Termux | `npx bitpanel install` |
| Starts after reboot | Termux:Boot replays pm2 | systemd |
| Apps live in | `~/bitpanel/{apps,releases,sites,removed}` | `/srv/bitpanel/...` |
| Native modules | some have no Android build (sharp, swc, better-sqlite3); the panel warns before a build | all |
| Docker, ports below 1024 | no | yes |
| Tailscale | the Android app (no CLI) | CLI |
| Best for | side projects, demos, a personal agent | production apps |

Android may stop background apps. The boot hook takes a wakelock; keep the phone
on a charger and Wi-Fi.

## Update

```bash
npx bitpanel update
```

It runs the phone installer again: the newest release, your `.env` and apps kept.
