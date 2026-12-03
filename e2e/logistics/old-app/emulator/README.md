# Old app on an Android emulator (doc 19 §2b)

Runs the shipped old build (1.0.1 / 53) as a real release APK against the :4099 test API. The app repo is never edited: the APK is built from a copy.

## One-time setup (done 3 Dec 2026)
- JDK 17 is in `~/.local/jdk/jdk-17.0.21.1+2`. The Android SDK is in `~/Android/Sdk` and has platform 36, build-tools 35/36, NDK 27.1.12297006, cmake 3.22.1, the emulator and `system-images;android-35;google_apis;x86_64`.
- The AVD is `oldapp` (pixel_6). Start it: `~/Android/Sdk/emulator/emulator -avd oldapp -no-window -no-audio -gpu swiftshader_indirect -no-snapshot &`

## Build the old app from a copy
1. Copy the app without `.git` and build folders: `rsync -a --exclude .git --exclude android/app/build --exclude android/build --exclude android/.gradle <mobile-app>/ <copy>/`
2. Make two test-only edits **in the copy**:
   - `services/api.js`: set `BASE_URL_API` and `BASE_URL` to `http://10.0.2.2:4099`;
   - `android/app/src/main/AndroidManifest.xml`: add `android:usesCleartextTraffic="true"` to `<application>`. The repo has it on `<activity>`, where Android ignores it.
3. Install the packages: `rm -rf node_modules && npm ci --legacy-peer-deps`. The repo's own `node_modules` is stale (RN 0.74.1 against package.json 0.81.6), and react-native-fast-image needs `--legacy-peer-deps`.
4. Build, with `JAVA_HOME` set to the JDK:
   ```
   cd android
   echo sdk.dir=$HOME/Android/Sdk > local.properties
   ./gradlew generateCodegenArtifactsFromSchema -PreactNativeArchitectures=x86_64
   ./gradlew assembleRelease -PreactNativeArchitectures=x86_64
   adb install -r app/build/outputs/apk/release/app-release.apk
   ```

## Run the scenarios
Start the test API on the e2e database:
```
DB_URL=mongodb://localhost:27017/SimbaTasker_e2e ./start-test-api.sh
```
Create the emulator accounts, then run any case:
```
DB_URL=… node old-app/emulator/emu-ctl.js users
python3 -I old-app/emulator/scen.py <before|after> <off|block|maint|maint-android|maint-ios|versions> <cust|prov|corp|owner|guest> <login|reopen>
```
Each run adds one JSON line to `emu-results.jsonl` and saves screenshots in `emu-shots/`. The 3 Dec results are in `results-2026-12-03.jsonl`.

`realpush.js <fcm token>` sends the backend's "Update required" push **for real** through Firebase, using `simba.json`. Use it only with an emulator's token, for example from `emu-ctl.js user <email>`.

To run "before the fix", start the API from a `git worktree` of the committed backend.
