# Device inventory

- `boy-desktop`: local workstation.
- `home-cloud-1`: `c1.boshoven.dev`; SSH as `root`.
- `home-server-1`: `10.4.0.100`; SSH as `boy`. Root SSH and passwordless sudo were unavailable on 2026-12-12.

The working NixOS configuration checkout is `/home/boy/.config/nixos` on each device. `/etc/nixos` contains older installation configurations and is not the current source checkout.

When collecting device changes, compare working copies and preserve newer changes already in this repository. Keep plaintext runtime secrets, SSH keys, build results, and Python caches out of commits; `secrets/secrets.yaml` is SOPS encrypted.

SSH in the Codex environment may need `-F /dev/null` because the system SSH configuration can fail ownership checks.
