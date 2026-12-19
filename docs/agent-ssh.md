# Agent SSH access

`modules/system/agent-ssh-keys.nix` contains the public keys authorized for
`boy` on `boy-desktop`, `home-server-1`, and `home-cloud-1`, and for `agent`
in `ai-sandbox`. Existing authorized keys are preserved.

The dedicated private key was generated at
`/home/boy/.ssh/nixos-agent_ed25519` on `boy-desktop`. It has no passphrase,
so unattended agents can use it; its file permissions are owner-only.
Keep the private key outside this repository.

On 2026-12-19, the public key was also installed in each login user's
`~/.ssh/authorized_keys`, and the Nix configuration changes were copied into
the physical machines' `/home/boy/.config/nixos` checkouts. All four logins
were verified using only the dedicated key. No system rebuild was performed;
the desktop and home server require an interactive sudo password for that.

Connect with:

```sh
ssh -F /dev/null -i ~/.ssh/nixos-agent_ed25519 boy@boy-desktop
ssh -F /dev/null -i ~/.ssh/nixos-agent_ed25519 boy@10.4.0.100
ssh -F /dev/null -i ~/.ssh/nixos-agent_ed25519 boy@c1.boshoven.dev
```

The guest's existing network boundary allows SSH only from `home-server-1`.
Connect from the desktop through the server, keeping the private key local:

```sh
ssh -F /dev/null -i ~/.ssh/nixos-agent_ed25519 \
  -o 'ProxyCommand=ssh -F /dev/null -i ~/.ssh/nixos-agent_ed25519 -W %h:%p boy@10.4.0.100' \
  agent@192.168.83.2
```

Rebuild `home-server-1` and restart the managed guest to apply its updated
configuration, following `docs/ai-sandbox.md`.

This key grants login as the existing users; it does not add passwordless
sudo or root login. To revoke access, remove the public key from both the
shared list and each user's `~/.ssh/authorized_keys`, then rebuild all
affected systems to remove any declaratively installed copy as well.
