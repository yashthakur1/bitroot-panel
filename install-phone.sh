#!/data/data/com.termux/files/usr/bin/bash
# BitPanel Phone Server — install or update BitPanel on an Android phone (Termux).
#
#   npx bitpanel install        (the CLI runs this on Termux)
#   curl -fsSL https://raw.githubusercontent.com/yashthakur1/bitroot-panel/main/install-phone.sh | bash
#
# The server setup (install.sh) is apt-, systemd- and sudo-shaped; Android has
# none of them. This is the same result by Termux's means: pkg for packages,
# pm2 for processes, Termux:Boot instead of systemd. Running it again updates
# to the newest release and keeps .env, the port registry and your apps.
#
# Layout (docs/layout.md): the panel in ~/apps/bitroot-panel, apps in
# ~/bitpanel/{apps,releases,sites,removed} (no /srv on Android).
set -euo pipefail

REPO="https://github.com/yashthakur1/bitroot-panel.git"
APP_DIR="$HOME/apps/bitroot-panel"
ROOT="$HOME/bitpanel"
CONF="$HOME/.config/bitroot-panel"
PORT="${PORT:-3210}"

step() { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }
ok() { printf '  ✓ %s\n' "${*:-done}"; }
die() { printf '\n!! %s\n' "$*" >&2; exit 1; }

[ -n "${PREFIX:-}" ] && command -v pkg >/dev/null 2>&1 || die "This is the phone installer, for Termux on Android. On Linux run: npx bitpanel install"
[ "$(id -u)" -ne 0 ] || die "Run it as the Termux user, not root."

step "Packages (pkg)"
# garage comes from pkg: the upstream binary is glibc-linked and will not start
# here. termux-exec makes the #!/usr/bin/env shebangs of the panel's scripts work.
pkg update -y >/dev/null 2>&1 || true
pkg install -y nodejs git nginx openssh netcat-openbsd rclone termux-exec termux-api curl openssl-tool >/dev/null
pkg install -y garage >/dev/null 2>&1 || echo "  (garage not available from pkg here; Storage stays off)"
command -v pm2 >/dev/null 2>&1 || npm install -g pm2 >/dev/null
ok "node $(node -v), git, nginx, openssh, pm2"

step "BitPanel release"
TAG=""
if [ -n "${BITPANEL_VERSION:-}" ]; then
  TAG="v${BITPANEL_VERSION#v}"
else
  TAG=$(git ls-remote --tags --refs --sort=-v:refname "$REPO" 'v*' | head -1 | sed 's#.*/##')
fi
[ -n "$TAG" ] || die "Could not find a release tag; check the network."
mkdir -p "$HOME/apps"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch --depth 1 origin "refs/tags/$TAG:refs/tags/$TAG" >/dev/null 2>&1 || die "Could not fetch $TAG"
  git -C "$APP_DIR" checkout -q -f "$TAG"
  ok "updated to $TAG (your .env is kept)"
else
  # A tag, not a branch: that is how the panel knows its release and can update itself.
  git clone -q --depth 1 --branch "$TAG" "$REPO" "$APP_DIR" || die "Could not clone $TAG"
  ok "cloned $TAG"
fi

step "Build"
cd "$APP_DIR"
# --include=dev: the build needs TypeScript and the bundler, which npm skips
# when NODE_ENV=production is inherited.
env -u NODE_ENV npm install --include=dev --no-audit --no-fund >/dev/null
npm run build >/dev/null
ok "built"

step "Scripts in ~/bin"
mkdir -p "$HOME/bin"
for f in server-scripts/*; do
  head -c 2 "$f" | grep -q '^#!' && install -m 755 "$f" "$HOME/bin/"
done
grep -q 'HOME/bin' "$HOME/.bashrc" 2>/dev/null || printf '\nexport PATH="$HOME/bin:$PATH"\n' >> "$HOME/.bashrc"
ok "project, static-site, tunnel-add, bitp, …"

step "Where apps live"
mkdir -p "$CONF" "$ROOT/apps" "$ROOT/releases" "$ROOT/sites" "$ROOT/removed" \
  "$HOME/etc/nginx/sites" "$HOME/.config/bitpanel" "$HOME/.cloudflared"
[ -f "$CONF/paths.env" ] || printf 'BITPANEL_ROOT=%s\n' "$ROOT" > "$CONF/paths.env"
ok "apps in $ROOT, the panel in $APP_DIR"

step "Settings (.env)"
if [ -f "$APP_DIR/.env" ]; then
  ok "kept the existing .env"
  PASS=""
else
  PASS=$(openssl rand -base64 18 | tr -dc 'A-Za-z0-9' | cut -c1-20)
  umask 077
  printf 'PORT=%s\nSESSION_SECRET=%s\nDASHBOARD_PASSWORD=%s\n' "$PORT" "$(openssl rand -hex 32)" "$PASS" > "$APP_DIR/.env"
  ok "new .env with a generated password"
fi

step "Start under pm2"
# PORT in the process environment: next start reads it from there, and a
# .env line alone leaves the panel on 3000.
if pm2 describe bitroot-panel >/dev/null 2>&1; then
  PORT="$PORT" pm2 restart bitroot-panel --update-env >/dev/null
else
  PORT="$PORT" pm2 start npm --name bitroot-panel --cwd "$APP_DIR" -- start >/dev/null
fi
if command -v garage >/dev/null 2>&1 && ! pm2 describe garage >/dev/null 2>&1; then
  pm2 start garage --name garage -- server >/dev/null 2>&1 || true
fi
pm2 save >/dev/null
ok "running"

step "Start again after a reboot"
# No systemd: Termux:Boot runs ~/.termux/boot/* at boot, and this replays the
# pm2 list saved above. The wakelock keeps Android from freezing Termux.
mkdir -p "$HOME/.termux/boot"
cat > "$HOME/.termux/boot/bitpanel" <<'EOF'
#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
sshd
pm2 resurrect
EOF
chmod 755 "$HOME/.termux/boot/bitpanel"
termux-wake-lock 2>/dev/null || true
ok "~/.termux/boot/bitpanel (needs the Termux:Boot app, opened once)"

printf '\n\033[1mBitPanel Phone Server is running.\033[0m\n'
printf '  Open   http://localhost:%s  on this phone\n' "$PORT"
[ -n "$PASS" ] && printf '  Password  %s   (also in %s/.env)\n' "$PASS" "$APP_DIR"
cat <<EOF

  Next:
  1. Install the Termux:Boot app (F-Droid) and open it once.
  2. In Android settings, turn off battery optimisation for Termux.
  3. Install the Tailscale app to reach the panel from your laptop.
  The setup wizard in the panel does the rest (tunnel, domains, storage).
EOF
