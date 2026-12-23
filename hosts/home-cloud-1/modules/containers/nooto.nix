{ ... }: {
  systemd.tmpfiles.rules = [
    "d /var/lib/nooto 0700 1000 1000 -"
  ];

  virtualisation.oci-containers.containers.nooto = {
    image = "registry.c1.boshoven.dev/stuffsels/nooto:0.1.0";
    ports = [ "127.0.0.1:13358:8080" ];
    environment.NOOTO_ORIGIN = "https://nooto.boshoven.dev";
    volumes = [ "/var/lib/nooto:/app/.data" ];
  };
}
