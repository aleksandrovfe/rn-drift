#!/usr/bin/env bash
# Pin the changelog inputs of the change dataset to the corpus freeze (2026-12-09).
# Needs corpus/raw/_git/{expo,fbjs,rnfb} from `npm run corpus:fetch` (full commit history, treeless).
set -euo pipefail
cd "$(dirname "$0")"
RAW=raw; G=$RAW/_git; C=../corpus/raw/_git
mkdir -p "$G" "$RAW/src" "$RAW/npm"

# React Native core: CHANGELOG.md on main at the last commit before the end of the freeze day
[ -d "$G/rn-core" ] || git clone -q --filter=tree:0 --no-checkout https://github.com/facebook/react-native.git "$G/rn-core"
RN_SHA=b0c9abbe12cbfff5ef778e04472a1bf2434f4c24 # rev-list -1 --before=2026-12-09T23:59:59Z origin/main
git -C "$G/rn-core" show "$RN_SHA:CHANGELOG.md" > "$RAW/src/rn_CHANGELOG.md"

# Expo: every package CHANGELOG.md at the corpus commit
EXPO_SHA=7deed81f9a05875e33dfbac0e9659ff7a9279b61
if [ ! -d "$G/expo-shallow" ]; then
  git clone -q --depth 1 --filter=blob:none --no-checkout https://github.com/expo/expo.git "$G/expo-shallow"
  git -C "$G/expo-shallow" fetch -q --depth 1 origin "$EXPO_SHA"
  git -C "$G/expo-shallow" sparse-checkout set --no-cone 'packages/*/CHANGELOG.md' 'packages/@expo/*/CHANGELOG.md' 'CHANGELOG.md'
fi
git -C "$G/expo-shallow" checkout -q "$EXPO_SHA"

# Firebase JS SDK: every package CHANGELOG.md at the corpus tag
if [ ! -d "$G/fbjs-shallow" ]; then
  git clone -q --depth 1 --filter=blob:none --no-checkout https://github.com/firebase/firebase-js-sdk.git "$G/fbjs-shallow"
  git -C "$G/fbjs-shallow" fetch -q --depth 1 origin tag firebase@13.5.0
  git -C "$G/fbjs-shallow" sparse-checkout set --no-cone 'packages/*/CHANGELOG.md'
fi
git -C "$G/fbjs-shallow" checkout -q firebase@13.5.0

# React Native Firebase: CHANGELOG.md and migration guides at the corpus tag
git -C "$C/rnfb" show v27.2.0:CHANGELOG.md > "$RAW/src/rnfb_CHANGELOG.md"
for v in 22 23 24 25 26 27; do git -C "$C/rnfb" show "v27.2.0:docs/migrating-to-v$v.mdx" > "$RAW/src/rnfb_migrating-to-v$v.mdx"; done

# npm publish times (release dates, first RC); entries after the freeze are ignored downstream
for p in react-native firebase; do
  curl -sf "https://registry.npmjs.org/$p" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const t=JSON.parse(s).time;delete t.created;delete t.modified;process.stdout.write(JSON.stringify(t))})' > "$RAW/npm/$p.json"
done
echo ok
