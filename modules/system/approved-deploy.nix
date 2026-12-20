{ config, pkgs, ... }:
let
  state = "/var/lib/nixos-approved-deploy";
  roots = "/nix/var/nix/gcroots/nixos-approved-deploy";
  common = ''
    if (( EUID != 0 )); then
      echo "This operation requires administrator approval through sudo." >&2
      exit 1
    fi
    umask 077
    install -d -m 0700 -o root -g root ${state} ${roots}
    exec 9>${state}/lock
    flock 9
  '';
  approve = pkgs.writeShellApplication {
    name = "nixos-deploy-approve";
    runtimeInputs = [ pkgs.coreutils pkgs.util-linux pkgs.nix ];
    text = ''
      if (( $# != 1 )); then
        echo "Usage: sudo nixos-deploy-approve SYSTEM_STORE_PATH | --revoke" >&2
        exit 1
      fi
      ${common}
      if [[ $1 == --revoke ]]; then
        rm -f ${roots}/pending
        echo "Pending deployment approval revoked."
        exit 0
      fi
      system=$(realpath -e -- "$1")
      case "$system" in
        /nix/store/*-nixos-system-${config.networking.hostName}-*) ;;
        *) echo "Expected a system store path for ${config.networking.hostName}." >&2; exit 1 ;;
      esac
      if [[ $(dirname -- "$system") != /nix/store || ! -x $system/bin/switch-to-configuration ]]; then
        echo "Expected a top-level NixOS system, not a file inside one." >&2
        exit 1
      fi
      nix-store --check-validity "$system" 9>&-
      # This direct GC root pins exactly the approved immutable artifact.
      rm -f ${roots}/pending.new
      nix-store --realise "$system" --add-root ${roots}/pending.new >/dev/null 9>&-
      mv -Tf ${roots}/pending.new ${roots}/pending
      echo "Approved one deployment of $system"
    '';
  };
  activate = pkgs.writeShellApplication {
    name = "nixos-deploy-activate";
    runtimeInputs = [ pkgs.coreutils pkgs.util-linux pkgs.nix ];
    text = ''
      ${common}
      if [[ ! -L ${roots}/pending ]]; then
        echo "No approved deployment. Ask an administrator to approve a built system." >&2
        exit 1
      fi
      system=$(readlink -e ${roots}/pending)
      # Consume before running anything. Failure requires a fresh approval too.
      mv -Tf ${roots}/pending ${roots}/activating
      trap 'rm -f ${roots}/activating' EXIT
      echo "Activating approved system $system"
      nix-env --profile /nix/var/nix/profiles/system --set "$system" 9>&-
      "$system/bin/switch-to-configuration" switch 9>&-
      echo "Deployed $system"
    '';
  };
  request = pkgs.writeShellApplication {
    name = "nixos-deploy-request";
    text = ''
      if (( $# != 0 )); then
        echo "Usage: nixos-deploy-request (no target or other arguments)" >&2
        exit 1
      fi
      exec /run/wrappers/bin/sudo -n -- ${pkgs.systemd}/bin/systemctl start nixos-approved-deploy.service
    '';
  };
in
{
  environment.systemPackages = [ approve request ];

  systemd.tmpfiles.rules = [
    "d ${state} 0700 root root -"
    "d ${roots} 0700 root root -"
  ];
  systemd.services.nixos-approved-deploy = {
    description = "Activate one administrator-approved NixOS system";
    # Activation may update this service's definition. Do not stop its own job.
    restartIfChanged = false;
    stopIfChanged = false;
    serviceConfig = {
      Type = "oneshot";
      ExecStart = "${activate}/bin/nixos-deploy-activate";
      UMask = "0077";
      TimeoutStartSec = "infinity";
      Environment = [ "HOME=/root" "NIX_USER_CONF_FILES=/dev/null" ];
    };
  };

  # Exact arguments, root only, and no caller-controlled environment or target.
  security.sudo.extraRules = [{
    users = [ "agent" ];
    runAs = "root";
    commands = [{
      command = "${pkgs.systemd}/bin/systemctl start nixos-approved-deploy.service";
      options = [ "NOPASSWD" "NOSETENV" ];
    }];
  }];
}
