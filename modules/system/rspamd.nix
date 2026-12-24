{ ... }: {
  # CVE-2026-156562. Block client-supplied serialized values until Redis is patched.
  services.redis.servers.rspamd.settings.rename-command = "RESTORE \"\"";

  # Keep learning data separate from Redis instances used by other services.
  services.redis.servers.rspamd = {
    enable = true;
    bind = "127.0.0.1";
    port = 6380;
    appendOnly = true;
  };

  services.rspamd = {
    enable = true;

    workers = {
      # HTTP scanning API, also used by rspamc.
      normal.bindSockets = [ "127.0.0.1:11333" ];

      # Access the WebUI through an SSH tunnel; localhost is trusted by Rspamd.
      controller.bindSockets = [ "127.0.0.1:11334" ];

    };

    locals."redis.conf".text = ''
      servers = "127.0.0.1:6380";
    '';
  };

  systemd.services.rspamd = {
    after = [ "redis-rspamd.service" ];
    requires = [ "redis-rspamd.service" ];
  };
}
