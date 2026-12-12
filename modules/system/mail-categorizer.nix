{ config, lib, pkgs, ... }:
let
  cfg = config.services.mail-categorizer;
  settings = pkgs.writeText "mail-categorizer.json" (builtins.toJSON {
    host = "imap.mailbox.org";
    port = 993;
    sourceFolder = "INBOX";
    # The mail client displays this IMAP special-use folder as "Spam".
    spamFolder = "Junk";
    spamScore = 15;
    rspamdUrl = "http://127.0.0.1:11333/checkv2";
    batchSize = 100;
    maxMessageBytes = 20 * 1024 * 1024;
    inherit (cfg) move rules learning;
  });
in {
  options.services.mail-categorizer = {
    enable = lib.mkEnableOption "mailbox.org IMAP categorization";
    move = lib.mkOption {
      type = lib.types.bool;
      default = false;
      description = "Move messages to existing category folders instead of reporting proposed moves.";
    };
    learning = {
      enable = lib.mkOption {
        type = lib.types.bool;
        default = true;
        description = "Learn category corrections from changes between IMAP folder snapshots.";
      };
      classes = lib.mkOption {
        type = lib.types.attrsOf lib.types.str;
        default = {
          INBOX = "inbox";
          Junk = "junk";
          Newsletters = "newsletters";
          Promotions = "promotions";
          Reports = "reports";
          Social = "social";
          Updates = "updates";
        };
        description = "Watched IMAP folders and their Rspamd class names.";
      };
      minExamples = lib.mkOption { type = lib.types.ints.positive; default = 20; };
      confidence = lib.mkOption { type = lib.types.float; default = 0.95; };
      snapshotBatchSize = lib.mkOption { type = lib.types.ints.positive; default = 500; };
      controllerUrl = lib.mkOption {
        type = lib.types.str;
        default = "http://127.0.0.1:11334";
      };
    };
    rules = lib.mkOption {
      type = lib.types.listOf (lib.types.submodule {
        options = {
          folder = lib.mkOption { type = lib.types.str; };
          headers = lib.mkOption {
            type = lib.types.attrsOf lib.types.str;
            description = "Header names and case-insensitive Python regular expressions; all must match.";
          };
        };
      });
      default = [
        { folder = "Promotions"; headers.Subject = "\\b(sale|discount|coupon|promo code|special offer|korting|aanbieding|actiecode)\\b"; }
        { folder = "Reports"; headers.Subject = "\\b(daily|weekly|monthly|dagelijks|wekelijks|maandelijks)\\b.*\\b(report|summary|rapport|overzicht)\\b"; }
        { folder = "Social"; headers.From = "@([a-z0-9-]+\\.)*(facebookmail\\.com|linkedin\\.com|x\\.com|twitter\\.com|instagram\\.com)>?$"; }
        { folder = "Newsletters"; headers."List-Unsubscribe" = ".+"; }
        { folder = "Updates"; headers.Subject = "\\b(order confirmation|shipping confirmation|delivery update|security alert|password reset|bestelbevestiging|verzendbevestiging|bezorgupdate)\\b"; }
      ];
      description = "Ordered category rules; the first match wins after the spam check.";
    };
  };

  config = lib.mkIf cfg.enable {
    assertions = [{
      assertion = !cfg.learning.enable || (
        builtins.length (builtins.attrValues cfg.learning.classes) >= 2
        && builtins.length (lib.unique (builtins.attrValues cfg.learning.classes))
          == builtins.length (builtins.attrValues cfg.learning.classes)
        && lib.all (name: builtins.match "[a-z][a-z0-9_]*" name != null)
          (builtins.attrValues cfg.learning.classes)
        && cfg.learning.confidence >= 0.0 && cfg.learning.confidence <= 1.0
      );
      message = "Mail learning requires distinct lowercase class names and confidence between 0 and 1.";
    }];

    # Keep the default binary classifier intact. Category tokens and the learn
    # cache use their own Redis key prefixes and never affect spam scores.
    services.rspamd.locals = lib.mkIf cfg.learning.enable {
      "statistic.conf".text = ''
        classifier "bayes" {
          name = "bayes";
          backend = "redis";
          new_schema = true;
          tokenizer { name = "osb"; }
          cache { }
          min_tokens = 11;
          min_learns = 200;
          statfile { symbol = "BAYES_HAM"; spam = false; }
          statfile { symbol = "BAYES_SPAM"; spam = true; }
          learn_condition = 'return require("lua_bayes_learn").can_learn';
        }
        classifier "bayes" {
          name = "mail_categories";
          prefix = "MAIL_CATEGORIES%l";
          backend = "redis";
          new_schema = true;
          tokenizer { name = "osb"; }
          cache { }
          cache_prefix = "mail_categories_learned";
          min_tokens = 1;
          min_learns = ${toString cfg.learning.minExamples};
          learn_condition = 'return require("lua_bayes_learn").can_learn';
          ${lib.concatMapStringsSep "\n" (name: ''
            statfile {
              symbol = "MAIL_CATEGORY_${lib.toUpper name}";
              class = "${name}";
            }
          '') (builtins.attrValues cfg.learning.classes)}
        }
      '';
      "groups.conf".text = ''
        group "mail_categories" {
          symbols = {
          ${lib.concatMapStringsSep "\n" (name: ''
            "MAIL_CATEGORY_${lib.toUpper name}" { weight = 0.0; }
          '') (builtins.attrValues cfg.learning.classes)}
          }
        }
      '';
    };

    # Add mailbox/credentials to secrets/secrets.yaml with sops. Its value is
    # JSON: {"username":"boy@boshoven.dev","password":"<IMAP password>"}.
    # Never put the actual password in this module or the Nix store.
    sops.secrets."mailbox/credentials" = {};

    systemd.services.mail-categorizer = {
      description = "Categorize mailbox.org Inbox messages using Rspamd and header rules";
      wants = [ "network-online.target" ];
      requires = [ "rspamd.service" ];
      after = [ "network-online.target" "rspamd.service" ];
      serviceConfig = {
        Type = "oneshot";
        DynamicUser = true;
        StateDirectory = "mail-categorizer";
        StateDirectoryMode = "0700";
        LoadCredential = "imap.json:${config.sops.secrets."mailbox/credentials".path}";
        ExecStart = "${pkgs.python3}/bin/python3 ${./mail-categorizer.py} ${settings}";
        TimeoutStartSec = "30min";
        UMask = "0077";
        NoNewPrivileges = true;
        PrivateTmp = true;
        PrivateDevices = true;
        ProtectSystem = "strict";
        ProtectHome = true;
        ProtectKernelTunables = true;
        ProtectKernelModules = true;
        ProtectControlGroups = true;
        RestrictSUIDSGID = true;
        RestrictAddressFamilies = [ "AF_INET" "AF_INET6" "AF_UNIX" ];
      };
    };

    systemd.timers.mail-categorizer = {
      wantedBy = [ "timers.target" ];
      timerConfig = {
        OnBootSec = "5min";
        OnUnitInactiveSec = "5min";
      };
    };
  };
}
