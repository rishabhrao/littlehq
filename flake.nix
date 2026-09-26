{
  description = "Little HQ development foundation";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      systems = [ "aarch64-darwin" "x86_64-darwin" "aarch64-linux" "x86_64-linux" ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
    in {
      devShells = forAllSystems (system:
        let pkgs = import nixpkgs { inherit system; };
        in {
          default = pkgs.mkShell {
            packages = with pkgs; [ git gh curl jq ripgrep fd just python3 ];
            shellHook = ''
              printf '%s\n' "Little HQ · foundation shell · see docs/development.md"
            '';
          };
        });
    };
}
