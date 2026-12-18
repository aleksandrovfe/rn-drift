#!/usr/bin/env bash
# Type-only sandboxes for checking each change record against real package typings
# (before/after the change). Versions = latest of each line published on or before the
# corpus freeze 2026-12-09 (npm time). Separate from the grader's ./sandboxes on purpose:
# these hold more packages, and the grader's frozen set stays as it was measured.
set -euo pipefail
cd "$(dirname "$0")"
P=raw/probe; TGZ=$P/.tgz
mkdir -p "$P" "$TGZ"
NPM_FLAGS=(--ignore-scripts --no-audit --no-fund --no-package-lock --legacy-peer-deps --omit=peer --no-save)

rn_tgz() { local f="$TGZ/react-native-$1.tgz"; [ -f "$f" ] || (cd "$TGZ" && npm pack "react-native@$1" --silent >/dev/null); echo "$f"; }
mk() { # mk <name> <rn version or -> <npm packages...>
  local name=$1 rn=$2; shift 2; local d="$P/$name"
  if [ -f "$d/.done" ]; then echo "skip $name"; return; fi
  rm -rf "$d"; mkdir -p "$d"
  echo '{"name":"probe","version":"1.0.0","private":true}' > "$d/package.json"
  (cd "$d" && npm i "${NPM_FLAGS[@]}" "$@" >/dev/null 2>&1)
  if [ "$rn" != "-" ]; then
    local f; f=$(rn_tgz "$rn"); rm -rf "$d/node_modules/react-native"; mkdir -p "$d/node_modules/react-native"
    tar xzf "$f" -C "$d/node_modules/react-native" --strip-components=1
  fi
  local lib='["es2022"]'; case $name in fb*) lib='["es2022","dom"]';; esac
  cat > "$d/tsconfig.json" <<EOF
{ "compilerOptions": { "strict": true, "noEmit": true, "skipLibCheck": true, "target": "es2022", "module": "esnext", "moduleResolution": "bundler", "jsx": "react-jsx", "lib": $lib, "types": [], "esModuleInterop": true, "allowSyntheticDefaultImports": true, "moduleDetection": "force" }, "files": ["snippet.tsx"] }
EOF
  touch "$d/.done"; echo "ok $name"
}

for v in 0.86.3 0.87.1 0.88.2 0.89.0; do m=${v#0.}; m=${m%%.*}; mk "rn0$m" "$v" "@types/react@19" "@react-native/virtualized-lists@$v"; done
# rn086s = RN 0.86 with the opt-in Strict TypeScript API (became the default in 0.87); same packages, other tsconfig
mkdir -p "$P/rn086s"; ln -sfn ../rn086/node_modules "$P/rn086s/node_modules"
sed 's/"moduleDetection": "force"/"moduleDetection": "force", "customConditions": ["react-native-strict-api"]/' "$P/rn086/tsconfig.json" > "$P/rn086s/tsconfig.json"

EX57=(expo-router@57.0.32 expo-file-system@57.0.7 expo-sqlite@57.0.7 expo-calendar@57.0.7 expo-font@57.0.4 expo-modules-core@57.0.26 expo-notifications@57.0.26 expo-updates@57.0.29 expo-location@57.0.24)
EX58=(expo-router@58.0.35 expo-file-system@58.0.17 expo-sqlite@58.0.18 expo-calendar@58.0.8 expo-font@58.0.12 expo-modules-core@58.2.1 expo-notifications@58.1.11 expo-updates@58.0.23 expo-observe@58.1.1 expo-app-metrics@58.1.1 expo-location@58.0.24)
mk ex57 0.86.3 "@types/react@19" "@react-native/virtualized-lists@0.86.3" "${EX57[@]}"
mk ex58 0.88.2 "@types/react@19" "@react-native/virtualized-lists@0.88.2" "${EX58[@]}"

for v in 12.16.0 12.17.1 12.18.0 12.19.0 13.2.0 13.4.0; do n=${v%.*}; mk "fb${n//./}" - "firebase@$v"; done

RNFB_PKGS=(app ai analytics app-check auth firestore functions messaging remote-config storage database crashlytics perf installations in-app-messaging app-distribution)
rnfb() { local v=$1 rn=$2 extra=${3:-}; local a=(); for p in "${RNFB_PKGS[@]}" $extra; do a+=("@react-native-firebase/$p@$v"); done
  mk "rnfb${v%%.*}" "$rn" "@types/react@19" "@react-native/virtualized-lists@$rn" "${a[@]}"; }
rnfb 25.1.0 0.81.6 ml
rnfb 26.4.2 0.81.6 ml
rnfb 27.2.0 0.88.2
echo "probe sandboxes: $(ls "$P" | grep -v '^\.' | wc -l | tr -d ' ')"
