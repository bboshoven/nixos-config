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

## Binary cache checks

Do not introduce local source builds of packages or their dependencies without
explicit user approval. This includes package additions, upgrades, flake input
updates, overlays, overrides, and kernel or driver changes.

Before committing, compare the base and proposed build plans for each affected
host or VM on its target platform. Run this from each revision with HOST set
to the configuration name:

```sh
nix build --dry-run --no-link --no-write-lock-file ".#nixosConfigurations.${HOST}.config.system.build.toplevel"
```

Inspect new entries under `will be built`, including transitive dependencies.
Normal NixOS and Home Manager configuration assembly is expected. For outputs
already present locally, verify the exact store paths in a configured trusted
binary cache, for example with `nix path-info --store https://cache.nixos.org STORE_PATH`.
A matching package version alone does not establish cache availability.

If a new source build is required or cache availability cannot be verified,
use a compatible cached build or defer the change. If an exception is needed,
explain the affected hosts, packages, build cost, and any security trade-offs
and obtain approval before compiling or committing. Summarize the cache checks
and any approved exceptions in the PR.
