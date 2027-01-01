{ lib, pkgs, ... }: {
  # Remove once nixpkgs includes the OpenSSH 10.7 security fixes.
  programs.ssh.package = lib.mkIf (lib.versionOlder pkgs.openssh.version "10.7") (
    pkgs.openssh.overrideAttrs (old: {
      version = "10.7p2";
      src = pkgs.fetchurl {
        url = "https://cdn.openbsd.org/pub/OpenBSD/OpenSSH/portable/openssh-10.7p2.tar.gz";
        hash = "sha256-FvkQB64LlzC6+qLV8uzwheA+gV0sQoPDJbS/uyDRJGA=";
      };
      # The 10.6p2 stdlib include fix is already upstream.
      patches = builtins.filter (p: (p.name or "") != "openssh-auth-passwd-include-stdlib.patch") old.patches;
    })
  );

  services.openssh = {
    enable = true;
    settings = {
      PermitRootLogin = "no";
      PasswordAuthentication = true; # Set to false for SSH keys
    };
  };
}

