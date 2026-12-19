{ pkgs, ... }:

{
  imports = [ ../../modules/system/rire.nix ];

  services.rire = {
    enable = true;
    host = "192.168.83.2";
    # Pangolin authenticates access through the host’s existing Newt connector.
    authMode = "proxy";
    settings = {
      workflows = [{
        id = "assistant";
        name = "Workspace assistant";
        instructions = "Help with the request in the trigger data. Inspect the workspace as needed. Plan and perform one useful step per turn, then propose a concrete next prompt until the request is complete. Ask for input when essential context is missing. Do not edit files in this read-only workflow.";
        workingDirectory = "/home/agent/workspace";
        sandbox = "read-only";
        maxSteps = 8;
        stepTimeoutSeconds = 300;
        maxRunSeconds = 1800;
      }];
      schedules = [];
      webhooks = [];
    };
  };
  networking.hostName = "ai-sandbox";
  system.stateVersion = "26.11";

  microvm = {
    hypervisor = "qemu";
    vcpu = 4;
    mem = 4096;
    # Include only the guest closure, never a share of the host's Nix store.
    shares = [];
    storeOnDisk = true;
    writableStoreOverlay = "/nix/.rw-store";
    volumes = [{
      image = "root.img";
      mountPoint = "/";
      label = "ai-sandbox-root";
      size = 65536;
    }];
    interfaces = [{
      type = "tap";
      id = "vm-ai";
      mac = "02:00:00:00:83:02";
    }];
  };

  networking = {
    useDHCP = false;
    enableIPv6 = false;
    nameservers = [ "1.1.1.1" "9.9.9.9" ];
    defaultGateway = { address = "192.168.83.1"; interface = "eth0"; };
    interfaces.eth0.ipv4.addresses = [{
      address = "192.168.83.2";
      prefixLength = 30;
    }];
    # Only the host can initiate connections through the host-side boundary.
    firewall.allowedTCPPorts = [ 22 8787 ];
  };
  # Keep the interface name independent of the hypervisor's PCI topology.
  boot.kernelParams = [ "net.ifnames=0" ];

  users.users.agent = {
    isNormalUser = true;
    home = "/home/agent";
    openssh.authorizedKeys.keys = [
      "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMy3/7d3Vx4pF/+yrfHJFtrIL+tmI7wreyjEqh05ICl6 boy@boy-desktop"
    ] ++ import ../../modules/system/agent-ssh-keys.nix;
  };
  services.openssh = {
    enable = true;
    settings = {
      PasswordAuthentication = false;
      KbdInteractiveAuthentication = false;
      PermitRootLogin = "no";
      AllowUsers = [ "agent" ];
      AllowAgentForwarding = false;
      AllowTcpForwarding = false;
      X11Forwarding = false;
    };
  };
  security.sudo.enable = false;
  systemd.tmpfiles.rules = [ "d /home/agent/workspace 0700 agent users -" ];

  nix.settings.experimental-features = [ "nix-command" "flakes" ];
  environment.systemPackages = [
    # This pinned Codex package relies on bundled native dependencies. The
    # generic Cargo hook forces system libraries that it does not supply.
    (pkgs.codex.overrideAttrs { dontCargoUseSystemLibs = true; })
  ] ++ (with pkgs; [ git ripgrep curl jq nodejs python3 ]);
}
