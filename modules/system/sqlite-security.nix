{ lib, ... }:
{
  # Remove when nixpkgs ships SQLite 3.55.0 or later (CVE-2026-159445 and related fixes).
  nixpkgs.overlays = [
    (final: prev: {
      sqlite = if prev.sqlite.version != "3.54.1" then prev.sqlite else prev.sqlite.overrideAttrs (old: {
        version = "3.55.0";
        src = final.fetchurl {
          url = "https://sqlite.org/2026/sqlite-src-3550000.zip";
          hash = "sha256-JTKYszC7XHgDXbMzRhC3qtPwP5L2B5pmerItWOPJGo8=";
        };
        docsrc = final.fetchurl {
          url = "https://sqlite.org/2026/sqlite-doc-3550000.zip";
          hash = "sha256-9FwzSyqjdXdpQg1qAUTNysuEo9MK/PsRsR/0TGqHuFg=";
        };
        # The CLI hardening backports are upstream in 3.55. Keep the big-endian test fix.
        patches = builtins.filter (p: !(lib.hasInfix "CVE-2026-119586" p.name)) old.patches;
      });
    })
  ];
}
