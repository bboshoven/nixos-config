# Device inventory

- `boy-desktop`: local workstation.
- `home-cloud-1`: `c1.boshoven.dev`; SSH as `boy`.
- `home-server-1`: `10.4.0.100`; SSH as `boy`.

Root SSH is disabled and sudo for `boy` requires a password on both servers
(verified 2026-12-20). Do not assume unattended root administration is available.

The agent migration is deployed on all machines (verified 2026-12-20).
The dedicated agent key logs in only as `agent` on the physical machines and
the VM; see `docs/agent-ssh.md` for commands. Agents work from their
own checkout under `/home/agent`, build without sudo, and may request only a
one-use deployment approved by an administrator. Do not grant arbitrary
passwordless rebuilds or add agents to Nix `trusted-users`.

The sandbox checkout is `/home/agent/workspace/nixos-config`. Its dedicated
GitHub deploy key may push only `codex/*` branches. Protected branches are
merged by an administrator through pull requests; tag writes are blocked.
See `docs/agent-ssh.md` for the tested rules and baseline review requirements.
For PR creation, use `/home/agent/.local/bin/nixos-agent-pr create --title TITLE
--body-file FILE` (or the packaged `nixos-agent-pr` after deployment). Its
separate fine-grained token grants Pull requests write, without Contents write.
Keep the token outside Git and logs; the administrator retains merge approval.

The working NixOS configuration checkout is `/home/boy/.config/nixos` on each device. `/etc/nixos` contains older installation configurations and is not the current source checkout.

When collecting device changes, compare working copies and preserve newer changes already in this repository. Keep plaintext runtime secrets, SSH keys, build results, and Python caches out of commits; `secrets/secrets.yaml` is SOPS encrypted.

SSH in the Codex environment may need `-F /dev/null` because the system SSH configuration can fail ownership checks.
