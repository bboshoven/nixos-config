{ lib, pkgs, ... }:
{
  imports = [ ./approved-deploy.nix ];

  users.groups.agent = {};
  users.users.agent = {
    isNormalUser = true;
    group = "agent";
    extraGroups = lib.mkForce [];
    home = "/home/agent";
    homeMode = "0700";
    hashedPassword = "!";
    openssh.authorizedKeys.keys = import ./agent-ssh-keys.nix;
    packages = [ pkgs.git pkgs.ripgrep ];
  };

  # Ignore legacy runtime authorized_keys files, particularly the copy of the
  # agent key previously installed for boy. Only declarative keys grant access.
  services.openssh.authorizedKeysInHomedir = false;
  nix.settings.trusted-users = lib.mkForce [ "root" ];
  security.sudo.wheelNeedsPassword = true;
}
