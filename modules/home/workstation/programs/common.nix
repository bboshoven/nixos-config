{ pkgs, ... }: {
  home.packages = with pkgs; [
    vlc
    gimp3
    devenv
    bottles
    pdfarranger
    (chatgpt.override {
      # Use the app's bundled Codex rather than building a separate Rust CLI.
      codex = null;
      # The pinned Rust hook forces a system library unavailable to Tectonic.
      tectonic-unwrapped = tectonic-unwrapped.overrideAttrs (old: {
        dontCargoUseSystemLibs = true;
        nativeBuildInputs = (old.nativeBuildInputs or []) ++ [ cmake ];
      });
    })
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

