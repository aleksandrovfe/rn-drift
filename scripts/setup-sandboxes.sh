#!/usr/bin/env bash
# Builds one type-only sandbox per pinned package version under ./sandboxes.
# Each sandbox = package typings + tsconfig; the grader type-checks a snippet against it.
# No install scripts run (--ignore-scripts). react-native is unpacked from its tarball
# to get its bundled .d.ts without pulling the native toolchain.
set -euo pipefail
cd "$(dirname "$0")/.."
SB=sandboxes; TGZ=$SB/.tgz
mkdir -p "$SB" "$TGZ"
NPM_FLAGS=(--ignore-scripts --no-audit --no-fund --no-package-lock --legacy-peer-deps --omit=peer --no-save)

rn_tgz() { # cache react-native@$1 tarball
  local f="$TGZ/react-native-$1.tgz"
  [ -f "$f" ] || (cd "$TGZ" && npm pack "react-native@$1" --silent >/dev/null)
  echo "$f"
}

# mk <name> <react-native version or -> <npm packages...>
mk() {
  local name=$1 rn=$2; shift 2
  local d="$SB/$name"
  rm -rf "$d"; mkdir -p "$d"
  echo '{"name":"sb","version":"1.0.0","private":true}' > "$d/package.json"
  (cd "$d" && npm i "${NPM_FLAGS[@]}" "$@" >/dev/null 2>&1)
  if [ "$rn" != "-" ]; then
    local f; f=$(rn_tgz "$rn")
    mkdir -p "$d/node_modules/react-native"
    tar xzf "$f" -C "$d/node_modules/react-native" --strip-components=1
  fi
  local lib='["es2022"]'; case $name in fb*) lib='["es2022","dom"]';; esac
  cat > "$d/tsconfig.json" <<EOF
{ "compilerOptions": { "strict": true, "noEmit": true, "skipLibCheck": true, "target": "es2022", "module": "esnext", "moduleResolution": "bundler", "jsx": "react-jsx", "lib": $lib, "types": [], "esModuleInterop": true, "allowSyntheticDefaultImports": true, "moduleDetection": "force" }, "files": ["snippet.tsx"] }
EOF
  echo "ok $name"
}

# Firebase JS SDK
mk fb8  - firebase@8.10.1
mk fb13 - firebase@13.4.0

# React Native Firebase (RN version = one that version targets)
rnfb() { mk "rnfb${1%%.*}" "$2" "@react-native-firebase/app@$1" "@react-native-firebase/firestore@$1" "@react-native-firebase/auth@$1" "@types/react@$3" "@react-native/virtualized-lists@$2"; }
rnfb 21.14.0 0.76.9 18
rnfb 22.4.0  0.79.7 19
rnfb 23.8.8  0.81.6 19
rnfb 24.1.1  0.81.6 19
rnfb 25.1.0  0.81.6 19
rnfb 26.4.2  0.81.6 19
rnfb 27.2.0  0.88.1 19

# React Native: 0.60 via DefinitelyTyped, 0.72+ ships its own types
mk rn060t - @types/react-native@0.60.31 @types/react@16.14.60
mk rn072 0.72.17 @types/react@18 @react-native/virtualized-lists@0.72.8
for v in 0.76.9 0.77.3 0.79.7 0.81.6 0.83.10 0.85.3 0.88.1; do
  m=${v#0.}; m=${m%%.*}; tr=19; [ "$m" -le 77 ] && tr=18
  mk "rn0$m" "$v" "@types/react@$tr" "@react-native/virtualized-lists@$v"
done

# Expo SDKs (module versions from each SDK's bundledNativeModules.json)
mk ex50 0.73.11 @types/react@18 expo-av@~13.10.6 expo-file-system@~16.0.9 expo-camera@~14.1.3 expo-notifications@~0.27.8 expo-modules-core@1.11.14 @react-native/virtualized-lists@0.73
mk ex52 0.76.9  @types/react@18 expo-av@~15.0.2 expo-video@~2.0.6 expo-audio@~0.3.5 expo-file-system@~18.0.12 expo-camera@~16.0.18 expo-notifications@~0.29.14 expo-modules-core@2.2.3 @react-native/virtualized-lists@0.76.9
mk ex54 0.81.6  @types/react@19 expo-av@~16.0.8 expo-video@~3.0.16 expo-audio@~1.1.1 expo-file-system@~19.0.24 expo-camera@~17.0.10 expo-notifications@~0.32.17 expo-modules-core@3.0.30 @react-native/virtualized-lists@0.81.6
mk ex58 0.88.1  @types/react@19 expo-video@~58.0.14 expo-audio@~58.0.12 expo-file-system@~58.0.15 expo-camera@~58.0.14 expo-notifications@~58.1.10 expo-modules-core@~58.2.0 @react-native/virtualized-lists@0.88.1

echo "sandboxes ready: $(ls "$SB" | wc -l | tr -d ' ')"
