# Agent kit

Sets up a coding agent on the server (OpenCode for now) so that it goes live
only through `bitp`.

| File | Goes to |
|---|---|
| `skills/bitpanel/SKILL.md` | `~/.config/opencode/skills/bitpanel/SKILL.md` |
| `opencode/opencode.jsonc` | `~/.config/opencode/opencode.jsonc` (merge with what is there) |
| `opencode/AGENTS-bitpanel.md` | add to the end of `~/.config/opencode/AGENTS.md` |

To give the agent its own Linux user (recommended), run on the server, as the
panel's user:

```sh
bash agent-kit/setup-agent-user.sh            # user opencode, /srv/hetz-coding-projects
```

It does every step below, and more: the user, the shared projects folder, the
panel setting, bitp for all users, the OpenCode files and pairing, the token,
and a systemd service `opencode-agent`. Safe to run again.

**Limit:** the agent's deployed apps still build and run as the panel's user.
An agent that wants to can put code in its own app's build script. Until apps
run as a separate user, keep `laravel-admin`-style agent apps under review.

By hand, without a separate user:

1. In the panel, make an agent token named after the agent (Activity → Tokens,
   kind agent, for example `opencode`). Apps it creates are owned by `agent:opencode`.
2. As the agent's Linux user: `bitp login` and paste the token.
3. Give the agent's service a PATH that has `bitp` and nothing else from `~/bin`:
   ```sh
   mkdir -p ~/.bitpanel-agent/bin && ln -sf ~/bin/bp ~/.bitpanel-agent/bin/bp
   opencode service set env PATH "$HOME/.bitpanel-agent/bin:$HOME/.opencode/bin:/usr/local/bin:/usr/bin:/bin"
   opencode service restart
   ```
4. Check: `opencode debug agents` lists the deny rules for every agent.

The deny rules hold even when a session approves everything else. They are a
fence for an agent that follows rules. While the agent runs as the same Linux
user as the panel, they are not a wall: the wall is a separate user for the agent.
