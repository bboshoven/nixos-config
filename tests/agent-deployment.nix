{ pkgs }:
let
  fixture = name: exitCode: pkgs.runCommand "nixos-system-deploy-test-${name}" {} ''
    mkdir -p "$out/bin"
    cat > "$out/bin/switch-to-configuration" <<'SCRIPT'
    #!${pkgs.runtimeShell}
    test "$(id -u)" = 0
    echo "${name} $1" >> /var/lib/deployment-test-log
    exit ${toString exitCode}
    SCRIPT
    chmod +x "$out/bin/switch-to-configuration"
  '';
  approved = fixture "approved" 0;
  replacement = fixture "replacement" 0;
  broken = fixture "broken" 1;
  wrongHost = pkgs.runCommand "nixos-system-other-host-fixture" {} ''
    mkdir -p "$out/bin"
    touch "$out/bin/switch-to-configuration"
    chmod +x "$out/bin/switch-to-configuration"
  '';
in
pkgs.testers.runNixOSTest {
  name = "agent-approved-deployment";
  requiredFeatures.kvm = false;
  nodes.machine = { ... }: {
    imports = [ ../modules/system/user.nix ../modules/system/openssh.nix ];
    networking.hostName = "deploy-test";
    environment.systemPackages = [ pkgs.openssh ];
    # Keep the fixture store paths available inside the test VM.
    environment.etc."deployment-test-fixtures".text = ''
      ${approved}
      ${replacement}
      ${broken}
      ${wrongHost}
    '';
    virtualisation.memorySize = 1024;
    system.stateVersion = "26.11";
  };
  testScript = ''
    import shlex

    start_all()
    machine.wait_for_unit("sshd.service")

    def agent(command: str) -> str:
        return "su -s /bin/sh agent -c " + shlex.quote(command)

    def request() -> str:
        machine.succeed("systemctl reset-failed")
        return agent("nixos-deploy-request")

    with subtest("separate account, no administrator privileges or writable approvals"):
        assert machine.succeed("id -Gn agent").strip() == "agent"
        machine.fail(agent("sudo -n id"))
        machine.fail(agent("sudo -n nixos-rebuild switch"))
        machine.fail(agent("nixos-deploy-approve ${approved}"))
        machine.fail(agent("touch /var/lib/nixos-approved-deploy/lock"))
        machine.fail(agent("ln -s ${approved} /nix/var/nix/gcroots/nixos-approved-deploy/pending"))
        machine.fail(agent("ls /home/boy"))
        machine.fail(agent("nixos-deploy-request ${approved}"))
        machine.fail(agent("sudo -n ${pkgs.systemd}/bin/systemctl start sshd.service"))
        machine.fail(agent("sudo -n ${pkgs.systemd}/bin/systemctl start nixos-approved-deploy.service sshd.service"))
        machine.fail(request())
        machine.fail("test -e /var/lib/deployment-test-log")

    with subtest("legacy boy runtime keys are ignored; new agent login works"):
        machine.succeed("ssh-keygen -q -t ed25519 -N ''' -f /tmp/test-agent-key")
        machine.succeed("install -d -m 0700 -o boy -g users /home/boy/.ssh")
        machine.succeed("install -m 0600 -o boy -g users /tmp/test-agent-key.pub /home/boy/.ssh/authorized_keys")
        machine.succeed("rm /etc/ssh/authorized_keys.d/agent; install -m 0644 /tmp/test-agent-key.pub /etc/ssh/authorized_keys.d/agent")
        ssh = "ssh -F /dev/null -i /tmp/test-agent-key -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null "
        machine.fail(ssh + "boy@localhost true")
        machine.fail(ssh + "root@localhost true")
        assert machine.succeed(ssh + "agent@localhost id -un").strip() == "agent"

    with subtest("approval checks target and host"):
        machine.fail("nixos-deploy-approve /tmp")
        machine.fail("nixos-deploy-approve ${approved}/bin")
        machine.fail("nixos-deploy-approve ${wrongHost}")
        machine.succeed("nixos-deploy-approve ${approved}")
        assert machine.succeed("readlink /nix/var/nix/gcroots/nixos-approved-deploy/pending").strip() == "${approved}"

    with subtest("only the approved artifact activates, once"):
        machine.succeed(request())
        assert machine.succeed("cat /var/lib/deployment-test-log").strip() == "approved switch"
        assert machine.succeed("readlink -f /nix/var/nix/profiles/system").strip() == "${approved}"
        machine.fail(request())
        assert machine.succeed("wc -l < /var/lib/deployment-test-log").strip() == "1"

    with subtest("replacement and revocation"):
        machine.succeed("nixos-deploy-approve ${approved}")
        machine.succeed("nixos-deploy-approve ${replacement}")
        machine.succeed(request())
        assert machine.succeed("tail -1 /var/lib/deployment-test-log").strip() == "replacement switch"
        machine.succeed("nixos-deploy-approve ${approved}")
        machine.succeed("nixos-deploy-approve --revoke")
        machine.fail(request())

    with subtest("failed activation also consumes approval"):
        machine.succeed("nixos-deploy-approve ${broken}")
        machine.fail(request())
        machine.fail("test -L /nix/var/nix/gcroots/nixos-approved-deploy/pending")
        machine.fail("test -L /nix/var/nix/gcroots/nixos-approved-deploy/activating")
        machine.fail(request())
        assert machine.succeed("tail -1 /var/lib/deployment-test-log").strip() == "broken switch"
        assert machine.succeed("wc -l < /var/lib/deployment-test-log").strip() == "3"
  '';
}
