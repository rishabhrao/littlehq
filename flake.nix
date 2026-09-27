{
  description = "Little HQ development foundation";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      systems = [ "aarch64-darwin" "x86_64-darwin" "aarch64-linux" "x86_64-linux" ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
    in {
      devShells = forAllSystems (system:
        let
          pkgs = import nixpkgs { inherit system; };
          herdr = pkgs.stdenvNoCC.mkDerivation {
            pname = "herdr";
            version = "0.8.2";
            src = pkgs.fetchurl {
              url = "https://github.com/herdrdev/herdr/releases/download/v0.8.2/herdr-macos-aarch64";
              hash = "sha256-pdT01QTYswnJH4EQUFWTAPq6MSWEJfU8UIUvyW9q5XQ=";
            };
            dontUnpack = true;
            installPhase = "install -Dm755 $src $out/bin/herdr";
          };
        in {
          default = pkgs.mkShell {
            packages = with pkgs; [ git gh curl jq coreutils ripgrep fd just python3 nodejs_24 pnpm rustc cargo pkg-config sqlite ]
              ++ lib.optionals stdenv.hostPlatform.isDarwin [ libiconv ]
              ++ lib.optional (system == "aarch64-darwin") herdr;
            shellHook = ''
              printf '%s\n' "Little HQ · foundation shell · see docs/development.md"
            '';
          };
        });
    };
}
