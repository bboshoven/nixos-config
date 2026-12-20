# Codex sandbox on home-server-1

`nixosConfigurations.ai-sandbox` is a separate NixOS host defined in
`hosts/ai-sandbox/configuration.nix`. It runs Codex CLI with 4 vCPUs,
4096 MiB RAM and a persistent 64 GiB guest disk. Guest packages, resources,
network addresses and authorized SSH public keys are configured there.
Disk size changes apply only to new images.

On `home-server-1`, `virtualisation.aiSandbox` manages this guest's lifecycle
and host-enforced network boundary. `virtualisation.aiSandbox.autostart`
controls whether it starts at boot. The host's resource limits and firewall
addresses are derived from the separate guest configuration.

The guest has its own kernel, root filesystem and writable Nix store. No host
directories, SSH agents, container sockets or GPUs are shared. The existing
agent SSH private key is explicitly copied into the guest for Rire.
The `agent` user has no sudo access. Its authorized keys are configured in
the guest host configuration. The shared agent key also enables outbound SSH.
The host VM service uses a private umask for its persistent disk and sockets.

The host enforces the network boundary, independently of the guest firewall:

- Public IPv4 TCP ports 80 and 443 are allowed for Codex, Git HTTPS and downloads.
- DNS is allowed only to 1.1.1.1 and 9.9.9.9 on TCP/UDP port 53.
- SSH (TCP 22) is allowed only to `virtualisation.aiSandbox.sshDestinations`:
  `10.1.0.10` (desktop), `10.4.0.100` (host), and `116.202.78.9` (cloud).
- Other private, link-local, loopback and reserved IPv4 destinations are blocked.
- Other new connections to host services, unsolicited forwarded ingress and all guest
  IPv6 traffic are blocked. The host can initiate SSH/SCP connections to the guest.

This permits arbitrary public web destinations, not only OpenAI. Code and
credentials placed inside the VM can be sent to those destinations. Use
dedicated, limited credentials, and keep production secrets outside the guest.
The deployed SSH exceptions grant command access as `agent` on the three
machines. These accounts have separate homes
and can request only an administrator-approved deployment; they cannot approve
configurations or run arbitrary commands as root. See `docs/agent-ssh.md`.

## Deploy and connect

The current source checkout on the server is `/home/boy/.config/nixos`.
Review and transfer these changes there, preserving any newer server edits.
Include the new module files when transferring or committing the flake.
From that checkout on `home-server-1`, with an interactive sudo password:

```bash
sudo nixos-rebuild switch --flake path:.#home-server-1
sudo systemctl start microvm@ai-sandbox.service
sudo systemctl status microvm@ai-sandbox.service
```

The server needs hardware virtualization enabled and a working `/dev/kvm`.
`virtualisation.aiSandbox.autostart = true` enables VM startup at host boot.
The guest's `rire.service` starts at guest boot and restarts on failure.

## Rire

Rire runs as a system service under the existing `agent` account, using its
saved Codex login in `/home/agent/.codex`. Workspaces and login credentials
remain on the persistent guest disk. Its initial assistant workflow is read-only
and operates on `/home/agent/workspace`; edit `services.rire.settings` in the
guest configuration to change workflows or add schedules and webhooks.

The package source is a snapshot in `pkgs/rire/source`, so the flake builds
without access to the workstation's sibling checkout. To update it, copy
`package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`,
`drizzle.config.ts`, `src/`, `web/`, and `drizzle/` from
the rire checkout there, update `npmDepsHash` if the lockfile changes, and
rebuild `home-server-1`. The application supports `CODEX_PATH` so the service
uses the guest's working Nix-packaged CLI instead of an npm binary. The package
builds the frontend into `dist/web/` and includes `drizzle/` for automatic SQLite
migrations. The service saves a database snapshot in `/var/lib/rire/backups/`
before each new package starts. A package rollback does not reverse database
migrations; restore the corresponding snapshot with the service stopped if needed.

Rire listens on `192.168.83.2:8787`. The host's existing boundary prevents
unsolicited forwarded ingress. The guest uses `services.rire.authMode = "proxy"`:
rire opens without a second login and relies on Pangolin for authentication.
The existing Newt connector on home-server-1 can reach this address directly.
Configure a Pangolin HTTP resource for `rire.boshoven.dev`, using that existing
site and target `http://192.168.83.2:8787`. Enable Pangolin login for the whole
resource, including API routes, and grant access to the intended users. No new
connector credentials, guest egress rules or host ports are needed.

Direct backend access bypasses Pangolin authentication. A host SSH tunnel is
also available for trusted local access:

```bash
ssh -F /dev/null -N -L 8787:192.168.83.2:8787 boy@10.4.0.100
```

Open <http://127.0.0.1:8787>; the interface connects automatically. Set
`services.rire.authMode = "token"` to require the application token again.
The API token is generated on the first service
start and retained in `/var/lib/rire/environment` (private to `agent`). Read it
without copying it into Git or the Nix store:

```bash
ssh -F /dev/null -o 'ProxyCommand=ssh -F /dev/null -W %h:%p boy@10.4.0.100' agent@192.168.83.2 'cat /var/lib/rire/environment'
```

Inside the guest, inspect `systemctl status rire` or `journalctl -u rire`.
Back up `/var/lib/rire` and `/home/agent/.codex` together with workspaces.
Rebuilding the host updates the declared guest runner and restarts the VM;
the persistent disk is retained. A VM restart interrupts active jobs, which
require explicit resume in the UI after checking any effects already made.

From the workstation, use ProxyJump without forwarding the SSH agent:

```bash
ssh -F /dev/null -a -J boy@10.4.0.100 agent@192.168.83.2
```

Inside the guest:

```bash
codex login --device-auth
cd ~/workspace
git clone https://github.com/OWNER/REPOSITORY.git
cd REPOSITORY
codex
```

Device login must be enabled for your account or workspace. API key login is
another option; supply it inside the guest, never in the Nix configuration.
See the [official Codex authentication documentation](https://developers.openai.com/codex/auth/).
Keep Codex's own sandbox and approval settings enabled as an additional layer.
Use a separate, limited Git credential if the repository is private; outbound
Git SSH on port 22 is blocked, so use HTTPS.

## Rire SSH access

The VM uses the existing `nixos-agent` identity, copied into
`/home/agent/.ssh/id_ed25519` with owner-only permissions on the persistent
guest disk. Its public key is in `modules/system/agent-ssh-keys.nix`.
The temporary dedicated Rire key has been replaced and its public entries
removed. See `docs/agent-ssh.md` for provisioning and revocation.

The guest declares SSH aliases and pinned host keys. From a workflow with
`sandbox = "workspace-write"` and `networkAccess = true`, run:

```bash
ssh boy-desktop hostname
ssh home-server-1 hostname
ssh home-cloud-1 hostname
```

The saved `nixos-management` workflow already enables these settings; the
default assistant remains read-only with no command network access. Rire's
service PATH includes OpenSSH. These aliases log in as `agent`, with only the
fixed deployment-request sudo permission. If machine IP addresses change,
update both the host's SSH
destination list and guest aliases/known-host entries.
After the rollout on 2026-12-20, outbound SSH from the VM to all three physical
machines was verified as `agent`, including the desktop at `10.1.0.10`, which
had timed out earlier that day.

## Transfer a local project and review changes

Copy only the files the agent needs. To work on local committed changes without
sharing the host working tree, create a bundle on the workstation:

```bash
git bundle create /tmp/project.bundle HEAD
scp -F /dev/null -o ProxyJump=boy@10.4.0.100 /tmp/project.bundle agent@192.168.83.2:workspace/
```

Inside the VM, clone it and then work in the new checkout:

```bash
cd ~/workspace
git clone project.bundle project
cd project
codex
git diff --binary HEAD > ~/workspace/changes.patch
```

Before generating the patch, use `git add -N` for any new files you want included.
On the workstation, retrieve and review the patch before applying it:

```bash
scp -F /dev/null -o ProxyJump=boy@10.4.0.100 agent@192.168.83.2:workspace/changes.patch /tmp/changes.patch
git apply --stat /tmp/changes.patch
git apply --check /tmp/changes.patch
```

Bundles contain reachable Git history; use a sanitized export instead if that
history includes sensitive data. Uncommitted workstation changes are not in a bundle.

## Stop or reset

On the server:

```bash
sudo systemctl stop microvm@ai-sandbox.service
```

The guest disk is `/var/lib/microvms/ai-sandbox/root.img`. Stopping the VM keeps
its workspace, login credentials and SSH host keys. To start fresh, stop the VM
and move this image to a private backup location before starting it again.
Expect a changed SSH host key after resetting. Do not mount an untrusted guest
filesystem on the host to retrieve files; transfer them over SSH instead.

## Future GPU inference

Prefer a separate inference service with an API reachable through an explicit,
narrow firewall exception. This keeps inference and the coding workspace
separate. The current module has no such exception and cannot reach an
inference server on the host or LAN.

Direct GPU passthrough is a separate configuration involving IOMMU groups and
VFIO. The passed-through GPU is generally unavailable to host applications.
Check whether the server uses it for transcoding or other services before
choosing this route. No GPU or host driver settings are changed here.

## Validation

Evaluate the complete server configuration without deploying it:

```bash
nix eval --raw path:.#nixosConfigurations.home-server-1.config.system.build.toplevel.drvPath
```

Evaluate or build the guest independently:

```bash
nix eval --raw path:.#nixosConfigurations.ai-sandbox.config.system.build.toplevel.drvPath
nix build path:.#nixosConfigurations.ai-sandbox.config.microvm.declaredRunner
```

Start the guest through the managed service on `home-server-1` so its host
firewall and TAP setup are in place.

The network regression test uses fresh user/network namespaces and synthetic
servers. It checks allowed web/DNS and explicit SSH connections, blocked other LAN/host connections,
IPv6, unsolicited ingress, source spoofing and idempotent firewall loading.
It does not boot the MicroVM or test the server's NAT and SSH configuration.
With `node`, `ip`, `nft`, `unshare`, `nsenter`, `sysctl` and `sleep` available:

```bash
rules=$(nix build --no-link --print-out-paths path:.#nixosConfigurations.home-server-1.config.system.build.aiSandboxFirewall)
unshare -Urn node tests/ai-sandbox-network.mjs "$rules"
```

The test refuses to run in the host namespaces. After deployment, verify login,
`codex --version`, public HTTPS and DNS from the guest, and confirm that
connections to `192.168.83.1` and non-SSH ports on `10.4.0.100` fail.
