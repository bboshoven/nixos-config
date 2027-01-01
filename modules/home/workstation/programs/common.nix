{ pkgs, inputs, ... }:
let
  chatgptApp = pkgs.chatgpt.override {
    # Use the app's bundled Codex rather than building a separate Rust CLI.
    codex = null;
    # The pinned Rust hook forces a system library unavailable to Tectonic.
    tectonic-unwrapped = pkgs.tectonic-unwrapped.overrideAttrs (old: {
      dontCargoUseSystemLibs = true;
      nativeBuildInputs = (old.nativeBuildInputs or []) ++ [ pkgs.cmake ];
    });
  };
  bundledCodex = pkgs.runCommand "chatgpt-codex" {} ''
    mkdir -p "$out/bin"
    ln -s ${chatgptApp}/lib/chatgpt/resources/codex "$out/bin/codex"
  '';
in {
  home.packages = with pkgs; [
    vlc
    gimp3
    inputs.devenv-pkgs.legacyPackages.${pkgs.stdenv.hostPlatform.system}.devenv
    bottles
    pdfarranger
    ((t3code.override { codex = bundledCodex; }).overrideAttrs (old: {
      buildCommand = old.buildCommand + ''
        for program in "$out/bin"/*; do
          wrapProgram "$program" --set T3CODE_TELEMETRY_ENABLED false
        done
      '';
    }))
    chatgptApp
    sieve-editor-gui
    curseforge
  ];

  programs = {
    direnv = {
      enable = true;
      enableBashIntegration = true;
      nix-direnv.enable = true;
    };

    bash.enable = true;
  };
}

