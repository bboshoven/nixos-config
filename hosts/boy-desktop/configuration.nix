{ config, pkgs, ... }: {
  imports = [
    ./hardware-configuration.nix
    ./system.nix
  ];

  # Bootloader.
  boot.loader.systemd-boot.enable = true;
  boot.loader.efi.canTouchEfiVariables = true;

  # NVIDIA 580 for the GTX 1080 fails to build against Linux 7.4 DRM APIs.
  boot.kernelPackages = pkgs.linuxPackages_7_3;

  networking.hostName = "boy-desktop"; # Define your hostname.

  services.avahi = {
    enable = true;
    nssmdns4 = true;
    openFirewall = true;
  };

  # Bluetooth
  hardware.bluetooth.enable = true;
  hardware.bluetooth.powerOnBoot = true;

  nixpkgs.config.allowUnfree = true;
  nix.settings.experimental-features = [ "nix-command" "flakes" ];
  system.stateVersion = "23.05"; # Did you read the comment?

}
