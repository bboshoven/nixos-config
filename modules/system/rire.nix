{ config, lib, pkgs, ... }:
let
  cfg = config.services.rire;
  settings = pkgs.writeText "rire-config.json" (builtins.toJSON cfg.settings);
in {
  options.services.rire = {
    enable = lib.mkEnableOption "the rire Codex workflow runner";
    package = lib.mkOption {
      type = lib.types.package;
      default = pkgs.callPackage ../../pkgs/rire {};
      description = "The rire package to run.";
    };
    user = lib.mkOption { type = lib.types.str; default = "agent"; };
    home = lib.mkOption { type = lib.types.str; default = "/home/agent"; };
    host = lib.mkOption { type = lib.types.str; default = "127.0.0.1"; };
    port = lib.mkOption { type = lib.types.port; default = 8787; };
    authMode = lib.mkOption {
      type = lib.types.enum [ "token" "proxy" ];
      default = "token";
      description = "Use proxy only behind Pangolin or another authenticated reverse proxy.";
    };
    settings = lib.mkOption {
      type = lib.types.attrs;
      description = "Workflow configuration; never put tokens or credentials here.";
    };
  };

  config = lib.mkIf cfg.enable {
    systemd.services.rire = {
      description = "Rire Codex workflow runner";
      wantedBy = [ "multi-user.target" ];
      wants = [ "network-online.target" ];
      after = [ "network-online.target" ];
      path = with pkgs; [ openssh git ripgrep curl jq nodejs_24 python3 bash coreutils findutils gnugrep gnused gnutar gzip ];
      environment = {
        HOME = cfg.home;
        CODEX_HOME = "${cfg.home}/.codex";
        # Use the guest's working Nix-packaged CLI and its existing login.
        CODEX_PATH = "/run/current-system/sw/bin/codex";
        RUNNER_MODE = "codex";
        AUTH_MODE = cfg.authMode;
        HOST = cfg.host;
        PORT = toString cfg.port;
        CONFIG_PATH = toString settings;
        DATABASE_PATH = "/var/lib/rire/runner.db";
      };
      preStart = ''
        # Retain an offline snapshot before this package can migrate the database.
        backup=/var/lib/rire/backups/${builtins.baseNameOf (toString cfg.package)}.db
        if [ -f /var/lib/rire/runner.db ] && [ ! -e "$backup" ]; then
          install -d -m 0700 /var/lib/rire/backups
          ${pkgs.nodejs_24}/bin/node --input-type=module - "$backup" <<'JS'
        import { DatabaseSync } from 'node:sqlite';
        const db = new DatabaseSync('/var/lib/rire/runner.db');
        try { db.prepare('VACUUM INTO ?').run(process.argv[2]); }
        finally { db.close(); }
        JS
        fi
        if [ ! -s /var/lib/rire/environment ]; then
          umask 077
          ${pkgs.nodejs_24}/bin/node -e 'console.log("API_TOKEN=" + require("node:crypto").randomBytes(32).toString("hex"))' > /var/lib/rire/environment
        fi
      '';
      serviceConfig = {
        User = cfg.user;
        StateDirectory = "rire";
        StateDirectoryMode = "0700";
        UMask = "0077";
        # The optional file is generated on first start, then retained.
        ExecStart = "${cfg.package}/bin/rire";
        EnvironmentFile = "-/var/lib/rire/environment";
        Restart = "on-failure";
        RestartSec = 5;
        KillMode = "control-group";
        TimeoutStopSec = 30;
      };
    };
  };
}
