{ ... }:
{
  # Remove when nixpkgs ships SQLite 3.55.0 or later (CVE-2026-159445 and related fixes).
  nixpkgs.overlays = [
    (final: prev: {
      sqlite = if prev.sqlite.version != "3.54.1" then prev.sqlite else prev.sqlite.overrideAttrs (_: {
        version = "3.55.0";
        src = final.fetchurl {
          url = "https://sqlite.org/2026/sqlite-src-3550000.zip";
          hash = "sha256-JTKYszC7XHgDXbMzRhC3qtPwP5L2B5pmerItWOPJGo8=";
        };
        docsrc = final.fetchurl {
          url = "https://sqlite.org/2026/sqlite-doc-3550000.zip";
          hash = "sha256-9FwzSyqjdXdpQg1qAUTNysuEo9MK/PsRsR/0TGqHuFg=";
        };
        # 3.55 includes the CLI hardening and big-endian test fix.
        patches = [ ];
      });
    })
  ];
}
