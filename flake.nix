{
  description = "Boy NixOS config";

  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";
    home-manager = {
      url = "github:nix-community/home-manager";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    microvm = {
      url = "github:microvm-nix/microvm.nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    zen-browser = {
      url = "github:0xc000022070/zen-browser-flake";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    nix-ld = {
      url = "github:Mic92/nix-ld";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    nixflix = {
      url = "github:kiriwalawren/nixflix";
      inputs.nixpkgs.follows = "nixpkgs";    
    };
    sops-nix = {
      url = "github:Mic92/sops-nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    curseforge = {
      url = "github:spitfire05/curseforge-appimage-nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs = { 
    self,
    nixpkgs,
    home-manager,
    nixflix,
    zen-browser,
    nix-ld,
    sops-nix,
    curseforge,
    ...
    }@inputs: {
      checks.x86_64-linux.agent-deployment = import ./tests/agent-deployment.nix {
        pkgs = nixpkgs.legacyPackages.x86_64-linux;
      };
      nixosConfigurations = {
        "ai-sandbox" = nixpkgs.lib.nixosSystem {
          system = "x86_64-linux";
          modules = [
            ./modules/system/sqlite-security.nix
            inputs.microvm.nixosModules.microvm
            ./hosts/ai-sandbox/configuration.nix
          ];
        };
        "home-server-1" = nixpkgs.lib.nixosSystem {
          system = "x86_64-linux";
          specialArgs = { inherit inputs; inherit (inputs) self nixpkgs home-manager; };
          modules = [
            ./modules/system/sqlite-security.nix
            ./hosts/home-server-1/configuration.nix
            sops-nix.nixosModules.default
            nixflix.nixosModules.default
            home-manager.nixosModules.home-manager
            {
              home-manager.useGlobalPkgs = true;
              home-manager.useUserPackages = true;
              home-manager.users.boy = import ./modules/home/server/default.nix;
            }
          ];
        };
        "home-cloud-1" = nixpkgs.lib.nixosSystem {
          system = "x86_64-linux";
          specialArgs = { inherit (inputs) self nixpkgs home-manager; };
          modules = [
            ./modules/system/sqlite-security.nix
            ./hosts/home-cloud-1/configuration.nix
            home-manager.nixosModules.home-manager
            {
              home-manager.useGlobalPkgs = true;
              home-manager.useUserPackages = true;
              home-manager.users.boy = import ./modules/home/server/default.nix;
            }
          ];
        };
        "boy-desktop" = nixpkgs.lib.nixosSystem {
          system = "x86_64-linux";
          specialArgs = { inherit inputs; };
          modules = [
            { nixpkgs.overlays = [curseforge.overlays.default]; }
            ./hosts/boy-desktop/configuration.nix
            home-manager.nixosModules.home-manager
            {
              programs.nix-ld.enable = true;
              home-manager.useGlobalPkgs = true;
              home-manager.useUserPackages = true;
              home-manager.users.boy = import ./modules/home/workstation/default.nix;
              home-manager.extraSpecialArgs = { inherit inputs; };
            }
          ];
        };
      };
  };
}
