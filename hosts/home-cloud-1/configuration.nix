{ config, pkgs, ... }: {
  imports = [
    ./hardware-configuration.nix
    ./system.nix
  ];

  # Use GRUB2 as the boot loader.
  # We use BIOS legacy boot (no UEFI).
  boot.loader.systemd-boot.enable = false;
  boot.loader.grub = {
    enable = true;
    efiSupport = false;
    devices = ["/dev/disk/by-id/nvme-SAMSUNG_MZVL2512HCJQ-00B00_S675NF0T330640" "/dev/disk/by-id/nvme-SAMSUNG_MZVL2512HCJQ-00B00_S675NF0T330808"];
    copyKernels = true;
  };
  boot.supportedFilesystems = [ "zfs" ];
  boot.kernelParams = ["boot.shell_on_fail"];

  # ZFS 2.4.4 supports kernels up to 7.2, so don't use linuxPackages_latest.
  # The LTS kernel is supported by ZFS and is the recommended choice for ZFS.
  boot.kernelPackages = pkgs.linuxPackages;

  networking.hostName = "home-cloud-1";
  networking.hostId = "00000001";

  users.users.root.initialHashedPassword = "";

  nixpkgs.config.allowUnfree = true;
  nix.settings.experimental-features = [ "nix-command" "flakes" ];
  system.stateVersion = "25.11"; # Adjust to your current version
}
