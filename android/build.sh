#!/bin/sh
# Builds android/out/tank-tactics.apk. Needs a JDK and the Android SDK (build-tools 34.0.0, platform 34).
set -e
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-$LOCALAPPDATA/Android/Sdk}"
BT="$SDK/build-tools/34.0.0"
JAR="$SDK/platforms/android-34/android.jar"
# Oracle's installer puts only some of the JDK's tools on PATH, so add the rest.
JH=$(java -XshowSettings:properties -version 2>&1 | sed -n 's/.*java\.home = //p' | tr -d '\r')
command -v cygpath >/dev/null && JH=$(cygpath -u "$JH")
PATH="$JH/bin:$PATH"

# The key that signs the app. It is git-ignored: keep a copy, because an update signed with a different
# key cannot be installed over the old app without uninstalling it (which loses what the app saved).
[ -f signing.keystore ] || keytool -genkeypair -keystore signing.keystore -storepass tanktactics \
  -alias tank -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Tank Tactics"

rm -rf out && mkdir -p out/classes out/dex
"$BT/aapt2" compile --dir res -o out/res.zip
"$BT/aapt2" link -o out/unsigned.apk -I "$JAR" --manifest AndroidManifest.xml out/res.zip
javac -Xlint:-options --release 11 -cp "$JAR" -d out/classes src/io/github/tanktactics/*.java
java -cp "$BT/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib "$JAR" --output out/dex out/classes/io/github/tanktactics/*.class
(cd out/dex && jar uf ../unsigned.apk classes.dex)
"$BT/zipalign" -f 4 out/unsigned.apk out/aligned.apk
java -jar "$BT/lib/apksigner.jar" sign --ks signing.keystore --ks-pass pass:tanktactics --out out/tank-tactics.apk out/aligned.apk
rm -f out/unsigned.apk out/aligned.apk out/res.zip out/tank-tactics.apk.idsig
java -jar "$BT/lib/apksigner.jar" verify --verbose out/tank-tactics.apk | head -4
echo "Built android/out/tank-tactics.apk"
