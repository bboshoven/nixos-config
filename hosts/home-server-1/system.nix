{ ... }: {
  imports = [
    ./modules/nvidia.nix
    ./modules/networking.nix

    ../../modules/system/user.nix
    ../../modules/system/ai-sandbox.nix
    ../../modules/system/locale.nix
    ../../modules/system/time.nix
    ../../modules/system/keyboard.nix
#    ../../modules/system/network-manager.nix
 
    ../../modules/system/pangolin-cert-import.nix
    ../../modules/system/gpg.nix
    ../../modules/system/sops.nix
    ../../modules/system/packages.nix
    ../../modules/system/nixflix.nix
    ../../modules/system/openssh.nix
    ../../modules/system/immich.nix
    ../../modules/system/vaultwarden.nix
    ../../modules/system/pihole.nix
    ../../modules/system/mosquitto.nix
    ../../modules/system/registry.nix
    ../../modules/system/rspamd.nix
    ../../modules/system/mail-categorizer.nix
    ../../modules/system/newt.nix
    ../../modules/system/containers/home-assistant.nix
  ];

  services.mail-categorizer.enable = true;
  services.mail-categorizer.move = true;

  virtualisation.aiSandbox.enable = true;
  virtualisation.aiSandbox.autostart = true;
  virtualisation.aiSandbox.sshDestinations = [
    "10.1.0.10" # boy-desktop
    "10.4.0.100" # home-server-1
    "116.202.78.9" # home-cloud-1 (c1.boshoven.dev)
  ];
}
