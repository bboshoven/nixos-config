{ lib, buildNpmPackage, nodejs_24, makeWrapper }:

buildNpmPackage {
  pname = "rire";
  version = "0.1.0";
  src = ./source;
  nodejs = nodejs_24;
  npmDepsHash = "sha256-X7uSa1XN3bqmeRONohnAx38hVch8FkPerwm2G+GUtmo=";
  npmFlags = [ "--ignore-scripts" ];
  nativeBuildInputs = [ makeWrapper ];

  installPhase = ''
    runHook preInstall
    npm prune --omit=dev --ignore-scripts
    mkdir -p $out/lib/rire $out/bin
    cp -r dist public node_modules package.json $out/lib/rire/
    makeWrapper ${nodejs_24}/bin/node $out/bin/rire \
      --chdir $out/lib/rire \
      --add-flags $out/lib/rire/dist/main.js
    runHook postInstall
  '';

  meta = {
    description = "Self-hosted Codex workflow runner and web interface";
    platforms = lib.platforms.linux;
    mainProgram = "rire";
  };
}
