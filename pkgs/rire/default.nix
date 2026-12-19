{ lib, buildNpmPackage, nodejs_24, makeWrapper, stdenv }:

buildNpmPackage {
  pname = "rire";
  version = "0.2.0";
  src = ./source;
  nodejs = nodejs_24;
  npmDepsHash = "sha256-BoQmRU6Fly9dpDjtno+2TGHrToiphSaK95KRCxVPqvU=";
  npmFlags = [ "--ignore-scripts" ];
  nativeBuildInputs = [ makeWrapper ];
  # The SQLite and frontend build addons ship native Linux binaries.
  LD_LIBRARY_PATH = lib.makeLibraryPath [ stdenv.cc.cc.lib ];

  installPhase = ''
    runHook preInstall
    npm prune --omit=dev --ignore-scripts
    mkdir -p $out/lib/rire $out/bin
    cp -r dist drizzle node_modules package.json $out/lib/rire/
    makeWrapper ${nodejs_24}/bin/node $out/bin/rire \
      --chdir $out/lib/rire \
      --prefix LD_LIBRARY_PATH : ${lib.makeLibraryPath [ stdenv.cc.cc.lib ]} \
      --add-flags $out/lib/rire/dist/main.js
    runHook postInstall
  '';

  doInstallCheck = true;
  installCheckPhase = ''
    runHook preInstallCheck
    cd $out/lib/rire
    ${nodejs_24}/bin/node --input-type=module -e '
      import { Store } from "./dist/store.js";
      const store = new Store(":memory:");
      store.close();
    '
    test -s dist/web/index.html
    runHook postInstallCheck
  '';

  meta = {
    description = "Self-hosted Codex workflow runner and web interface";
    platforms = lib.platforms.linux;
    mainProgram = "rire";
  };
}
