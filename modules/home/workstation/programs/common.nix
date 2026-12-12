{ pkgs, ... }: {
  home.packages = with pkgs; [
    vlc
    gimp3
    devenv
    bottles
    pdfarranger
    chatgpt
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

