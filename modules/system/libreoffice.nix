{ pkgs, inputs, ... }: {
  environment.systemPackages = with pkgs; [
    # Reuse the cached Qt build until the main pin provides one.
    inputs.devenv-pkgs.legacyPackages.${pkgs.stdenv.hostPlatform.system}.libreoffice-qt
    hunspell
    hunspellDicts.nl_NL
  ];
}