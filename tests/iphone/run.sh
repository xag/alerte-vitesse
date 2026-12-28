#!/bin/bash
# run.sh testSafari | testAccueil
# Roule sur l'A6 dans un iPhone simulé, l'app ouverte dans Safari puis depuis l'écran d'accueil. Résultats dans out/.
set -e
cd "$(dirname "$0")"
mkdir -p out
python3 -m http.server 8000 --directory ../.. >/dev/null 2>&1 &
which xcodegen >/dev/null || HOMEBREW_NO_AUTO_UPDATE=1 brew install -q xcodegen
xcodegen -q
DEVICE=$(xcrun simctl list devices available -j | python3 -c "
import json,sys
d=json.load(sys.stdin)['devices']
r=max((k for k in d if 'iOS' in k and any('iPhone' in x['name'] for x in d[k])), key=lambda k:[int(n) for n in k.split('iOS-')[1].split('-')])
x=[x for x in d[r] if 'iPhone' in x['name']][0]; print(x['udid']); print(r, x['name'], file=sys.stderr)")
xcrun simctl boot "$DEVICE" || true
xcrun simctl bootstatus "$DEVICE" -b >/dev/null
xcrun simctl privacy "$DEVICE" grant location com.apple.mobilesafari || true
for i in 1 2 3; do xcrun simctl openurl "$DEVICE" http://localhost:8000/ && break; sleep 10; done        # Safari se prépare pendant la construction
build() { xcodebuild build-for-testing -quiet -project Essai.xcodeproj -scheme Essai -destination "id=$DEVICE" -derivedDataPath dd; }
build || { sleep 20; build; }                      # le simulateur, tout juste démarré, n'est parfois pas encore trouvé
# 40 m/s : 144 km/h ; la route dure quatre minutes, puis recommence.
(while :; do xcrun simctl location "$DEVICE" start --speed=40 --interval=1 $(cat a6.txt); sleep 250; done) >/dev/null 2>&1 &
(i=0; while :; do xcrun simctl io "$DEVICE" screenshot "out/$(printf %03d $i).png"; i=$((i+1)); sleep 4; done) >/dev/null 2>&1 &
set +e
xcodebuild test-without-building -project Essai.xcodeproj -scheme Essai -destination "id=$DEVICE" -derivedDataPath dd -only-testing:"EssaiUI/Conduite/$1" > out/log.txt 2>&1
code=$?
grep -E "ESSAI|error:|passed|failed" out/log.txt | cut -c1-600 | head -150
kill $(jobs -p) 2>/dev/null
exit $code
