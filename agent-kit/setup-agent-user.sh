#!/usr/bin/env bash
# Move a coding agent (OpenCode) to its own Linux user, so that it cannot read
# the panel, the live services or their secrets, and has no sudo and no docker.
#
# Run it as the panel's user (the one with sudo), on the server. Files in the
# agent's home are tested with sudo: the panel's user cannot read that home.
#
#   bash agent-kit/setup-agent-user.sh [agent-user] [projects-dir]
# Defaults: opencode, /srv/hetz-coding-projects. Safe to run again.
#
# What it does:
#   1. creates the user and a "coders" group shared with the panel's user
#   2. moves ~/hetz-coding-projects to the shared folder and links the old path
#   3. tells the panel where projects are (BITPANEL_PROJECTS_ROOT), restarts it
#   4. copies OpenCode (program, settings, login, phone pairing) to the user and
#      stops it for the panel's user
#   5. moves the agent token (~/.config/bitpanel/token) to the user
#   6. installs the skill, the deny rules and a systemd service, and starts it
#
# What it does not do: the agent's deployed apps still build and run as the
# panel's user. See the README.
set -euo pipefail

AGENT="${1:-opencode}"
PROJECTS="${2:-/srv/hetz-coding-projects}"
ME="$(id -un)"
KIT="$(cd "$(dirname "$0")" && pwd)"
PANEL="${BITPANEL_APP:-$HOME/apps/bitroot-panel}"
AH="/home/$AGENT"
say() { printf '\n▸ %s\n' "$*"; }

[ "$(id -u)" -ne 0 ] || { echo "run this as the panel's user, not root" >&2; exit 1; }
sudo -n true 2>/dev/null || { echo "needs passwordless sudo" >&2; exit 1; }

say "user $AGENT and group coders"
sudo groupadd -f coders
id "$AGENT" >/dev/null 2>&1 || sudo useradd -m -s /bin/bash -G coders "$AGENT"
sudo usermod -aG coders "$ME"
for g in sudo docker; do
	if id -nG "$AGENT" | tr ' ' '\n' | grep -qx "$g"; then sudo gpasswd -d "$AGENT" "$g"; fi
done

say "projects in $PROJECTS"
sudo mkdir -p "$PROJECTS"
sudo chown "$AGENT:coders" "$PROJECTS"
sudo chmod 2775 "$PROJECTS"
OLD="$HOME/hetz-coding-projects"
if [ -d "$OLD" ] && [ ! -L "$OLD" ]; then
	shopt -s dotglob nullglob
	for p in "$OLD"/*; do sudo mv "$p" "$PROJECTS/"; done
	rmdir "$OLD"
fi
[ -e "$OLD" ] || ln -s "$PROJECTS" "$OLD"
sudo chown -R "$AGENT:coders" "$PROJECTS"
sudo find "$PROJECTS" -type d -exec chmod g+rwxs {} +
sudo find "$PROJECTS" -type f -exec chmod g+rw {} +
sudo -u "$AGENT" ln -sfn "$PROJECTS" "$AH/hetz-coding-projects"
for p in "$PROJECTS"/*/; do
	p="${p%/}"
	for d in "$p" "$p/.git"; do
		git config --global --get-all safe.directory | grep -qxF "$d" || git config --global --add safe.directory "$d"
	done
done

say "panel: BITPANEL_PROJECTS_ROOT"
ENV="$PANEL/.env"
if ! grep -q "^BITPANEL_PROJECTS_ROOT=" "$ENV"; then
	[ -z "$(tail -c1 "$ENV")" ] || echo >> "$ENV"
	echo "BITPANEL_PROJECTS_ROOT=$PROJECTS" >> "$ENV"
	"$HOME/bin/panel-restart" >/dev/null
fi

say "bitp for every user"
sudo install -d -m 755 /usr/local/lib/bitpanel
sudo install -m 644 "$PANEL/cli/bp.js" /usr/local/lib/bitpanel/bp.js
for c in bitp bp; do
	printf '#!/bin/sh\nexec node /usr/local/lib/bitpanel/bp.js "$@"\n' | sudo tee "/usr/local/bin/$c" >/dev/null
	sudo chmod 755 "/usr/local/bin/$c"
done

say "OpenCode to $AGENT"
if [ -x "$HOME/.opencode/bin/opencode" ] && ! sudo test -e "$AH/.opencode"; then
	"$HOME/.opencode/bin/opencode" service stop >/dev/null 2>&1 || true
	sudo -u "$AGENT" mkdir -p "$AH/.config" "$AH/.local/share" "$AH/.cache"
	sudo cp -a "$HOME/.opencode" "$AH/.opencode"
	[ -d "$HOME/.config/opencode" ] && sudo cp -a "$HOME/.config/opencode" "$AH/.config/opencode"
	[ -d "$HOME/.local/share/opencode" ] && sudo cp -a "$HOME/.local/share/opencode" "$AH/.local/share/opencode"
	[ -d "$HOME/.cache/opencode" ] && sudo cp -a "$HOME/.cache/opencode" "$AH/.cache/opencode"
	sudo chown -R "$AGENT:$AGENT" "$AH/.opencode" "$AH/.config" "$AH/.local" "$AH/.cache"
	# The pairing moves with it; two services must not share one.
	[ -f "$HOME/.config/opencode/service.json" ] && mv "$HOME/.config/opencode/service.json" "$HOME/.config/opencode/service.json.moved-to-$AGENT"
fi
sudo grep -q 'OpenCode and shared project files' "$AH/.bashrc" 2>/dev/null ||
	printf '\n# OpenCode and shared project files\nexport PATH="$HOME/.opencode/bin:$PATH"\numask 002\n' | sudo -u "$AGENT" tee -a "$AH/.bashrc" >/dev/null

say "agent token"
if [ -f "$HOME/.config/bitpanel/token" ]; then
	sudo -u "$AGENT" mkdir -p "$AH/.config/bitpanel"
	sudo install -o "$AGENT" -g "$AGENT" -m 600 "$HOME/.config/bitpanel/token" "$AH/.config/bitpanel/token"
	rm "$HOME/.config/bitpanel/token"
fi
sudo test -f "$AH/.config/bitpanel/token" || echo "  no token yet: make an agent token in the panel, then: sudo -u $AGENT -H bitp login"

say "skill and rules"
sudo -u "$AGENT" mkdir -p "$AH/.config/opencode/skills/bitpanel"
sudo install -o "$AGENT" -g "$AGENT" -m 644 "$KIT/skills/bitpanel/SKILL.md" "$AH/.config/opencode/skills/bitpanel/SKILL.md"
sudo grep -qs '"permissions"' "$AH/.config/opencode/opencode.jsonc" ||
	sudo install -o "$AGENT" -g "$AGENT" -m 644 "$KIT/opencode/opencode.jsonc" "$AH/.config/opencode/opencode.jsonc"
sudo -u "$AGENT" touch "$AH/.config/opencode/AGENTS.md"
sudo grep -q '^# Going live' "$AH/.config/opencode/AGENTS.md" ||
	sudo -u "$AGENT" tee -a "$AH/.config/opencode/AGENTS.md" < "$KIT/opencode/AGENTS-bitpanel.md" >/dev/null

say "service opencode-agent"
# Changing a service setting stops OpenCode, so change it only when it differs.
WANT_PATH="$AH/.opencode/bin:/usr/local/bin:/usr/bin:/bin"
sudo -u "$AGENT" -H "$AH/.opencode/bin/opencode" service get 2>/dev/null | grep -qF "\"PATH\": \"$WANT_PATH\"" ||
	sudo -u "$AGENT" -H "$AH/.opencode/bin/opencode" service set env PATH "$WANT_PATH" >/dev/null
sudo tee /etc/systemd/system/opencode-agent.service >/dev/null <<EOF
[Unit]
Description=OpenCode background service for the $AGENT user (coding agent)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$AGENT
Group=$AGENT
WorkingDirectory=$PROJECTS
UMask=0002
Environment=HOME=$AH
Environment=PATH=$AH/.opencode/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=$AH/.opencode/bin/opencode serve --service
Restart=on-failure
RestartSec=5
NoNewPrivileges=yes

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable opencode-agent.service >/dev/null
sudo systemctl is-active -q opencode-agent.service || sudo systemctl start opencode-agent.service
sudo systemctl is-active opencode-agent.service

say "done"
echo "  Open the OpenCode app on the phone. If it does not connect, pair again:"
echo "    sudo -u $AGENT -H bash -ic 'opencode pair --remote --yes'"
