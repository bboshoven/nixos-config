{ config, lib, pkgs, inputs, ... }:

let
  cfg = config.virtualisation.aiSandbox;
  guest = inputs.self.nixosConfigurations.ai-sandbox.config;
  tap = (builtins.head guest.microvm.interfaces).id;
  hostAddress = guest.networking.defaultGateway.address;
  guestAddress = (builtins.head guest.networking.interfaces.eth0.ipv4.addresses).address;
  firewallRules = pkgs.writeText "ai-sandbox-firewall.nft" ''
    destroy table inet ai_sandbox
    table inet ai_sandbox {
      set blocked_ipv4 {
        type ipv4_addr; flags interval;
        elements = {
          0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8,
          169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24,
          192.0.2.0/24, 192.168.0.0/16, 198.18.0.0/15,
          198.51.100.0/24, 203.0.113.0/24, 224.0.0.0/3
        }
      }
      set ssh_destinations {
        type ipv4_addr;
        elements = { ${lib.concatStringsSep ", " cfg.sshDestinations} }
      }
      chain input {
        type filter hook input priority -10; policy accept;
        iifname "${tap}" meta nfproto != ipv4 drop
        iifname "${tap}" ip saddr != ${guestAddress} drop
        # Only replies to connections initiated by the host (SSH/SCP).
        iifname "${tap}" ct state established,related accept
        iifname "${tap}" ip daddr @ssh_destinations tcp dport 22 accept
        iifname "${tap}" drop
      }
      chain forward {
        type filter hook forward priority -10; policy accept;
        iifname "${tap}" jump guest_egress
        oifname "${tap}" ct state established,related accept
        oifname "${tap}" drop
      }
      chain guest_egress {
        meta nfproto != ipv4 drop
        ip saddr != ${guestAddress} drop
        # Explicit SSH exceptions precede the private-network deny list.
        ip daddr @ssh_destinations tcp dport 22 accept
        ip daddr @blocked_ipv4 drop
        # Internet HTTP(S) for Codex, Git HTTPS and package downloads.
        tcp dport { 80, 443 } accept
        ip daddr { 1.1.1.1, 9.9.9.9 } udp dport 53 accept
        ip daddr { 1.1.1.1, 9.9.9.9 } tcp dport 53 accept
        drop
      }
    }
  '';
in
{
  imports = [ inputs.microvm.nixosModules.host ];

  options.virtualisation.aiSandbox = {
    enable = lib.mkEnableOption "the isolated Codex MicroVM";
    sshDestinations = lib.mkOption {
      type = lib.types.listOf (lib.types.strMatching "([0-9]{1,3}\\.){3}[0-9]{1,3}");
      default = [];
      description = "IPv4 destinations the guest may reach on TCP port 22, including host addresses.";
    };
    autostart = lib.mkOption {
      type = lib.types.bool;
      default = false;
      description = "Start the sandbox automatically at boot.";
    };
  };

  config = lib.mkMerge [
    { microvm.host.enable = lib.mkDefault cfg.enable; }
    (lib.mkIf cfg.enable {
      assertions = [{
        assertion = guest.users.users.agent.openssh.authorizedKeys.keys != [];
        message = "The ai-sandbox host must authorize an SSH public key for agent.";
      }];
      system.build.aiSandboxFirewall = firewallRules;

      microvm.vms.ai-sandbox = {
        inherit (cfg) autostart;
        evaluatedConfig = inputs.self.nixosConfigurations.ai-sandbox;
        restartIfChanged = true;
      };

      # Configure the TAP after microvm.nix creates it. Do not change the
      # server's existing network manager or DHCP configuration.
      systemd.services."microvm-tap-interfaces@ai-sandbox".serviceConfig.ExecStartPost = [
        "${pkgs.iproute2}/bin/ip address replace ${hostAddress}/30 dev ${tap}"
        "${pkgs.iproute2}/bin/ip link set ${tap} up"
      ];
      networking.dhcpcd.denyInterfaces = [ tap ];
      networking.networkmanager.unmanaged = [ "interface-name:${tap}" ];
      networking.nat = {
        enable = true;
        internalInterfaces = [ tap ];
      };

      # A separate nftables table works alongside the existing host firewall
      # and Podman without changing their firewall backend. Loading is atomic.
      systemd.services.ai-sandbox-firewall = {
        description = "Host-enforced AI sandbox network boundary";
        before = [ "microvm@ai-sandbox.service" ];
        serviceConfig = {
          Type = "oneshot";
          RemainAfterExit = true;
          ExecStart = "${pkgs.nftables}/bin/nft -f ${firewallRules}";
          ExecStop = "${pkgs.nftables}/bin/nft delete table inet ai_sandbox";
        };
      };
      systemd.services."microvm@ai-sandbox" = {
        requires = [ "ai-sandbox-firewall.service" "firewall.service" ];
        bindsTo = [ "ai-sandbox-firewall.service" ];
        after = [ "ai-sandbox-firewall.service" "firewall.service" ];
        serviceConfig = {
          ProtectHome = true;
          NoNewPrivileges = true;
          UMask = "0077";
          CPUQuota = "${toString (guest.microvm.vcpu * 100)}%";
          MemoryMax = "${toString (guest.microvm.mem + 1024)}M";
        };
      };
    })
  ];
}
