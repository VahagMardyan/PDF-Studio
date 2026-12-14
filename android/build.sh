#!/usr/bin/env bash
# Builds PDF Studio.apk without Gradle: aapt2 (resources) -> javac -> dx (dex) -> zipalign -> apksigner.
# Needs: JDK, aapt2, dx, zipalign, apksigner (Ubuntu: apt install android-sdk-build-tools apksigner zipalign)
# and an Android platform android.jar (API 34+), path in ANDROID_JAR.
set -euo pipefail
cd "$(dirname "$0")"
ANDROID_JAR=${ANDROID_JAR:-$HOME/android-tools/android-34.jar}
VERSION_CODE=${VERSION_CODE:-1}
VERSION_NAME=${VERSION_NAME:-1.0}
KEYSTORE=${KEYSTORE:-release.keystore}
B=build
rm -rf "$B" && mkdir -p "$B/classes" "$B/gen" "$B/assets/www/vendor" "$B/assets/www/icons"

# web app -> assets/www (no service worker needed inside the app)
W=..
cp "$W/index.html" "$W/style.css" "$W/app.js" "$W/docs.js" "$W/topdf.js" "$W/books.js" "$W/manifest.webmanifest" "$B/assets/www/"
cp "$W"/vendor/*.mjs "$W"/vendor/*.js "$W"/vendor/*.ttf "$W"/vendor/*.txt "$B/assets/www/vendor/"
cp "$W"/icons/*.png "$B/assets/www/icons/"

aapt2 compile --dir res -o "$B/res.zip"
aapt2 link -I "$ANDROID_JAR" --manifest AndroidManifest.xml -A "$B/assets" "$B/res.zip" \
  --java "$B/gen" --min-sdk-version 24 --target-sdk-version 34 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" -o "$B/unsigned.apk"

javac -nowarn --release 8 -Xlint:-options -encoding UTF-8 -classpath "$ANDROID_JAR" -d "$B/classes" \
  $(find src "$B/gen" -name '*.java')
"${DX:-$(command -v dx || echo /usr/lib/android-sdk/build-tools/debian/dx)}" --dex --min-sdk-version=24 --output="$B/classes.dex" "$B/classes"
(cd "$B" && zip -q -j unsigned.apk classes.dex)

zipalign -f -p 4 "$B/unsigned.apk" "$B/aligned.apk"
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -keystore "$KEYSTORE" -storepass pdfstudio -keypass pdfstudio -alias pdfstudio \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=PDF Studio" >/dev/null 2>&1
fi
apksigner sign --ks "$KEYSTORE" --ks-pass pass:pdfstudio --key-pass pass:pdfstudio --ks-key-alias pdfstudio \
  --min-sdk-version 24 --out "PDF-Studio.apk" "$B/aligned.apk"
apksigner verify "PDF-Studio.apk"
echo "Built $(pwd)/PDF-Studio.apk ($(du -h PDF-Studio.apk | cut -f1))"
