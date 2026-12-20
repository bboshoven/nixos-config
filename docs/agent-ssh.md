# Agent SSH access and approved deployments

## Accounts and keys

The three physical machines declare separate `boy` and `agent` accounts.
`boy` retains password-protected sudo and the personal `boy@boy-desktop` SSH
key. `agent` has a private home and group, a locked password, and no wheel,
Docker, or other supplementary groups. Its only sudo permission starts the
fixed `nixos-approved-deploy.service`; it cannot choose the system to deploy.
Only root is in Nix `trusted-users`. Direct root SSH is disabled.

`modules/system/agent-ssh-keys.nix` authorizes the dedicated key for `agent`,
not `boy`. Physical machines ignore home-directory `authorized_keys` files:
only declarative keys in `/etc/ssh/authorized_keys.d` grant access. This also
invalidates the legacy agent key entries installed in boy's runtime files.
Other users' runtime-only SSH keys must be added to their declarative
configuration before deployment; that includes any emergency access keys.

The existing VM account remains `agent`, with sudo disabled there. Its SSH
aliases now target the physical machines' `agent` accounts. The guest network
boundary still applies.

The private key is `/home/boy/.ssh/nixos-agent_ed25519` on the desktop and was
copied to `/home/agent/.ssh/id_ed25519` in the VM for Rire. Both copies have
owner-only permissions. Keep private keys outside this repository. The
previous temporary Rire identity was removed on 2026-12-20.

Connect with:

```sh
ssh -F /dev/null -i ~/.ssh/nixos-agent_ed25519 agent@boy-desktop
ssh -F /dev/null -i ~/.ssh/nixos-agent_ed25519 agent@10.4.0.100
ssh -F /dev/null -i ~/.ssh/nixos-agent_ed25519 agent@c1.boshoven.dev
```

To reach the guest without copying the desktop's private key:

```sh
ssh -F /dev/null -i ~/.ssh/nixos-agent_ed25519 \
  -o 'ProxyCommand=ssh -F /dev/null -i ~/.ssh/nixos-agent_ed25519 -W %h:%p agent@10.4.0.100' \
  agent@192.168.83.2
```

To revoke the agent identity, remove its public key from the shared list and
rebuild the affected systems. Delete its private copies when no longer needed.

## Working directories

The human checkout can stay in `/home/boy/.config/nixos`; `/home/boy` is private.
Agents should clone a separate repository under `/home/agent`, for example
`/home/agent/nixos-config`. They do not need access to boy's SSH keys, shell
configuration, credentials, or checkout. Use a separate, limited Git credential
if the repository is private.

Run agents under this account too. An agent process launched as `boy` still has
boy's filesystem permissions regardless of the account used for outbound SSH.

## Sandbox Git checkout

The VM has a checkout at `/home/agent/workspace/nixos-config`, initially on
`codex/agent-work`. Fetches use the public HTTPS origin. Pushes use a separate
repository deploy key over GitHub's SSH endpoint on port 443, with its published
Ed25519 host key pinned. The private key is
`/home/agent/.ssh/nixos-config-github_ed25519` (mode 0600) on the persistent VM
disk. It is separate from the machine-access key and must stay outside Git.

GitHub enforces these rulesets for `bboshoven/nixos-config`:

- [Protect branches outside codex](https://github.com/bboshoven/nixos-config/settings/rules/30057326):
  restrict creations, updates, deletions, and force pushes for all branches
  except `codex/**/*`.
- [Protect all tags](https://github.com/bboshoven/nixos-config/settings/rules/30057438):
  restrict tag creations, updates, deletions, and force pushes.

The branch ruleset has one bypass actor: Repository admin, set to **For pull
requests only**. Administrators merge reviewed changes through GitHub; direct
pushes outside `codex/*` are blocked for them too. The tag ruleset has no bypass
actors, so tag writes are blocked for everyone while it is active.

Live testing on 2026-12-20 showed that both a named `bboshoven` exception and
an administrator **Always** exception also allowed the deploy key through;
both were removed. With the pull-request-only branch exception, the actual
sandbox key successfully created and deleted a nested `codex/*` branch, while
GitHub rejected explicit pushes creating an outside branch and a tag (GH013).
Do not add an Always, Exempt, named-owner, Deploy keys, Write, or Maintain
bypass without rechecking the boundary. Local push settings are convenience
defaults; GitHub rules enforce the boundary with explicit refspecs too.

The deploy key is registered with write access in the repository's Deploy
keys settings. Remove that key in GitHub to revoke access; deleting a local
clone does not revoke it. The initial `codex/agent-work` push succeeded.

For new work in the VM:

```sh
cd /home/agent/workspace/nixos-config
git fetch origin
git switch -c codex/DESCRIPTION origin/main
# Edit, build, review the diff, and commit only the intended files.
git push -u origin HEAD
```

The owner reviews the branch and merges it through GitHub. The SSH key is for
Git operations. PR creation uses the separate credential below. Future CI must
treat agent branches as untrusted and must not expose deployment credentials
or privileged runners to their code without a separate approval boundary.

### Pull request credential

Use a fine-grained personal access token owned by `bboshoven`, scoped to only
`bboshoven/nixos-config`, with **Pull requests: Read and write** and the required
**Metadata: Read-only**. Leave Contents, Administration, Actions, Workflows,
and account permissions unselected. The token can manage PRs and reviews, not
just create them. GitHub's merge endpoints require Contents write permission,
which this token does not have. Keep the existing rulesets and SSH push key.

Give the token a finite expiration (the initial form uses 90 days). The owner
generates it in GitHub and, on the desktop, runs:

```sh
bash /home/boy/dev/nixos-config/scripts/install-agent-pr-token.sh
```

Paste it only into that script's hidden prompt. It transfers the token through
SSH directly to `/home/agent/.config/nixos-agent/github-pr-token` in the VM,
mode 0600 in a mode-0700 directory. No token goes in Git, a Nix expression, the
Nix store, command arguments, or chat. Any process running as `agent` can read
this credential, like its branch SSH key. Renew it through the same procedure;
revoke it in GitHub's fine-grained token settings when no longer needed.

The guest configuration packages `nixos-agent-pr`; until that configuration is
deployed, an identical helper can be installed at
`/home/agent/.local/bin/nixos-agent-pr`. From the sandbox checkout:

```sh
git push -u origin HEAD
/home/agent/.local/bin/nixos-agent-pr check
/home/agent/.local/bin/nixos-agent-pr create \
  --title 'Describe the resulting change' --body-file /tmp/pr-body.md
```

The helper defaults to the current branch, accepts only `codex/*` branches,
targets `main`, and reuses an existing open PR. Use `--draft` for a draft PR.
It contacts only `api.github.com` over verified HTTPS. These helper defaults
are convenience checks; GitHub token permissions and rulesets enforce access.

The clone follows committed GitHub history. This security baseline must be
reviewed and merged upstream before starting deployment work from `origin/main`.
After merging, fetch and branch from the updated `origin/main`; older agent
branches must incorporate the baseline before they are considered for approval.
Review future deployment diffs against this baseline so a configuration cannot
silently omit the agent account and deployment approval controls.

## Build, review, approve, deploy

Agents may edit, commit, test, and run `nixos-rebuild build --flake .#HOST`
without sudo. They submit their commit for human review. They cannot run an
arbitrary rebuild as root or change the protected approval state.

The administrator reviews the exact commit, including `flake.lock`, imported
code, and dependencies. Use immutable, pinned inputs; do not approve builds
that depend on mutable local paths outside the reviewed source. Import the
reviewed commit into the administrator's checkout, then build it independently
as `boy`, without sudo. For example:

```sh
cd /home/boy/.config/nixos
# HEAD must be the exact commit you reviewed, not a mutable working tree.
revision=$(git rev-parse HEAD)
system=$(nix build --no-link --print-out-paths \
  "git+file://$PWD?rev=$revision#nixosConfigurations.$(hostname).config.system.build.toplevel")
sudo nixos-deploy-approve "$system"
```

Do not run root Git operations on an agent-controlled repository. The approval
command does not read a checkout or run a build. It accepts a registered,
top-level `/nix/store/...-nixos-system-HOST-...` artifact for the local host and
creates a root-owned GC root for that exact artifact. Approving an artifact
means trusting all code it will execute as root; the host-name check is only
a guard against selecting the wrong machine.

The agent can then run, on that host:

```sh
nixos-deploy-request
```

The fixed service consumes the approval, sets the system profile to that
artifact, and runs its `switch-to-configuration switch`. Agents cannot supply
arguments, paths, environment settings, revisions, or additional services to
the privileged command. The service never evaluates either user's working
checkout. Approval changes and activation share a root-owned lock; the artifact
stays GC-rooted through activation.

An approval permits one activation attempt. Both success and failure consume
it; retry requires administrator approval again. A new approval replaces a
pending one. To revoke a pending approval:

```sh
sudo nixos-deploy-approve --revoke
```

An activation already running cannot be revoked this way. As with ordinary
`nixos-rebuild switch`, failed activation can leave a changed system profile
or partially changed services; an administrator must inspect and recover.
No automatic rollback to an older approved artifact is exposed to agents.

Inspect results with:

```sh
systemctl status nixos-approved-deploy.service
journalctl -u nixos-approved-deploy.service
```

Approval does not sandbox a configuration. Allowing agents to approve their
own artifacts, modify the approval service, or use arbitrary passwordless
`nixos-rebuild switch` would remove the privilege boundary.

## Initial rollout

These declarations need an initial interactive rebuild as `boy` on each
physical machine, from its current source checkout. Preserve newer local edits
when transferring the changed modules and flake. Include both new module files
and the test file when copying this change.

```sh
sudo nixos-rebuild switch --flake path:.#HOST
```

Keep an existing human SSH session open, verify personal-key access as `boy`
and dedicated-key access as `agent`, and check that the dedicated key cannot
log in as `boy`. End any existing agent SSH sessions running as `boy`; changing
keys does not terminate established sessions. The guest aliases change when
`home-server-1` is rebuilt and its managed VM is updated. Until all targets are
migrated, its old aliases may still use `boy`.

No new private keys or deployment credentials are provisioned by this change.
The migration was deployed and verified on all three physical machines and
the managed VM on 2026-12-20. Each active physical system matched its built
rollout artifact. Human-key access as `boy` and dedicated-key access as `agent`
worked; the dedicated key was rejected for `boy` on all three machines.
Live checks confirmed root SSH disabled, only root in Nix `trusted-users`,
root-owned mode-0700 approval directories, and exactly the fixed deployment
service start command in agent's sudo permissions. Rire was active, and the VM
successfully connected to all three physical machines as `agent`.

The desktop rollout uses ChatGPT's bundled Codex (`0.166.0-alpha.6`) to avoid
compiling the separate pinned CLI. Its Tectonic dependency has a targeted
bundled-library build override for the pinned Rust hook's packaging issue.
The VM's separately packaged Codex is unchanged.

## Verification

```sh
nix build --no-link path:.#checks.x86_64-linux.agent-deployment
```

The isolated NixOS VM test covers agent permissions, legacy SSH key rejection,
positive agent login, target validation, approval replacement and revocation,
activation, replay prevention, and consumption on failed activation. It can
run with software emulation when KVM is unavailable.
