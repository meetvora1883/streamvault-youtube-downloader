/* Post-sync Android patcher for StreamVault.
 * Run after `npx cap add android` and `npx cap sync android`:
 *   node patch_android.js
 */
const fs = require('fs');
const path = require('path');

const here = __dirname;
const androidDir = path.join(here, 'android');
const appDir = path.join(androidDir, 'app');
const mainDir = path.join(appDir, 'src', 'main');
const nativeDir = path.join(here, 'native');

if (!fs.existsSync(appDir)) {
  throw new Error('android/ project not found. Run "npx cap add android" first.');
}

function edit(file, fn) {
  if (!fs.existsSync(file)) return;
  const before = fs.readFileSync(file, 'utf8');
  const after = fn(before);
  if (after !== before) fs.writeFileSync(file, after, 'utf8');
}

// 1. Clean legacy package dir if present & copy all native Java classes to com.streamvault.app
const oldPkgRoot = path.join(mainDir, 'java', 'com', 'studio');
if (fs.existsSync(oldPkgRoot)) {
  fs.rmSync(oldPkgRoot, { recursive: true, force: true });
}

const pkgDir = path.join(mainDir, 'java', 'com', 'streamvault', 'app');
fs.mkdirSync(pkgDir, { recursive: true });

const javaFiles = [
  'MainActivity.java',
  'StudioEngine.java',
  'PoTokenGenerator.java',
  'ThumbnailProcessor.java',
  'NotificationActionReceiver.java',
  'DownloadForegroundService.java',
  'QuickSettingsTileService.java',
  'DownloadSchedulerWorker.java',
  'StreamVaultNotificationPlugin.java',
  'YouTubeLoginActivity.java',
];
for (const f of javaFiles) {
  fs.copyFileSync(path.join(nativeDir, f), path.join(pkgDir, f));
}

// Copy JVM unit tests
const testPkgDir = path.join(appDir, 'src', 'test', 'java', 'com', 'streamvault', 'app');
fs.mkdirSync(testPkgDir, { recursive: true });
const unitTestSrc = path.join(nativeDir, 'test', 'StreamVaultUnitTest.java');
if (fs.existsSync(unitTestSrc)) {
  fs.copyFileSync(unitTestSrc, path.join(testPkgDir, 'StreamVaultUnitTest.java'));
}

// 2. Copy XML resources (layout, drawable, xml/file_paths, xml/shortcuts)
const resDir = path.join(mainDir, 'res');
const layoutDir = path.join(resDir, 'layout');
const drawableDir = path.join(resDir, 'drawable');
const xmlDir = path.join(resDir, 'xml');
fs.mkdirSync(layoutDir, { recursive: true });
fs.mkdirSync(drawableDir, { recursive: true });
fs.mkdirSync(xmlDir, { recursive: true });

for (const lf of ['notification_download.xml', 'notification_download_collapsed.xml', 'notification_download_expanded.xml']) {
  const srcL = path.join(nativeDir, 'res', 'layout', lf);
  if (fs.existsSync(srcL)) fs.copyFileSync(srcL, path.join(layoutDir, lf));
}
const nativeDrawableDir = path.join(nativeDir, 'res', 'drawable');
if (fs.existsSync(nativeDrawableDir)) {
  for (const f of fs.readdirSync(nativeDrawableDir)) {
    if (f.endsWith('.xml')) {
      fs.copyFileSync(path.join(nativeDrawableDir, f), path.join(drawableDir, f));
    }
  }
}
fs.copyFileSync(
  path.join(nativeDir, 'res', 'xml', 'file_paths.xml'),
  path.join(xmlDir, 'file_paths.xml')
);
fs.copyFileSync(
  path.join(nativeDir, 'res', 'xml', 'shortcuts.xml'),
  path.join(xmlDir, 'shortcuts.xml')
);

// 2b. Copy native/assets (po_token.html & yt_dlp_plugins/) into android/app/src/main/assets/
function copyRecursive(src, dst) {
  if (!fs.existsSync(src)) return;
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dst, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}
copyRecursive(path.join(nativeDir, 'assets'), path.join(mainDir, 'assets'));

// 3. Update strings.xml with StreamVault branding and shortcut labels
const stringsPath = path.join(resDir, 'values', 'strings.xml');
edit(stringsPath, (s) => {
  s = s.replace(/<string name="app_name">.*?<\/string>/, '<string name="app_name">StreamVault</string>');
  s = s.replace(/<string name="title_activity_main">.*?<\/string>/, '<string name="title_activity_main">StreamVault</string>');
  s = s.replace(/<string name="package_name">.*?<\/string>/, '<string name="package_name">com.streamvault.app</string>');
  s = s.replace(/<string name="custom_url_scheme">.*?<\/string>/, '<string name="custom_url_scheme">com.streamvault.app</string>');
  if (!s.includes('shortcut_downloader')) {
    s = s.replace(
      '</resources>',
      `    <string name="shortcut_downloader">Downloader</string>\n` +
      `    <string name="shortcut_queue">Queue</string>\n` +
      `    <string name="shortcut_history">History</string>\n` +
      `</resources>`
    );
  }
  return s;
});

// 4. Patch android/app/build.gradle
const ytdlpVer = process.env.YTDLP_ANDROID_VERSION || '0.18.1';
const versionMetaPath = path.join(here, '..', '..', 'version.json');
const versionMeta = fs.existsSync(versionMetaPath) ? JSON.parse(fs.readFileSync(versionMetaPath, 'utf8')) : { version: '3.15.0', build_number: 31500 };
const buildVersionCode = Number(process.env.SV_BUILD_NUMBER || versionMeta.build_number || Math.floor(Date.now() / 60000));
const buildVersionName = String(process.env.SV_VERSION || versionMeta.version || '3.15.0');
edit(path.join(appDir, 'build.gradle'), (s) => {
  s = s.replace(/namespace\s+"[^"]+"/, 'namespace "com.streamvault.app"');
  s = s.replace(/applicationId\s+"[^"]+"/, 'applicationId "com.streamvault.app"');
  s = s.replace(/versionCode\s+\d+/, `versionCode ${buildVersionCode}`);
  s = s.replace(/versionName\s+"[^"]+"/, `versionName "${buildVersionName}"`);
  if (!s.includes('useLegacyPackaging')) {
    s = s.replace(/android\s*\{/, (m) => `${m}\n    // streamvault: yt-dlp ships native binaries that must be extracted at install time\n    packagingOptions { jniLibs { useLegacyPackaging = true } }`);
  }
  if (!s.includes('abiFilters')) {
    s = s.replace(/defaultConfig\s*\{/, (m) => `${m}\n        ndk { abiFilters 'arm64-v8a', 'armeabi-v7a' }`);
  }
  s = s.replace(/io\.github\.junkfood02\.youtubedl-android:(library|ffmpeg|aria2c):[^"'\s]+/g, `io.github.junkfood02.youtubedl-android:$1:${ytdlpVer}`);
  if (!s.includes('youtubedl-android:library')) {
    s = s.replace(/dependencies\s*\{/, (m) =>
      `${m}\n    implementation "io.github.junkfood02.youtubedl-android:library:${ytdlpVer}"\n` +
      `    implementation "io.github.junkfood02.youtubedl-android:ffmpeg:${ytdlpVer}"\n` +
      `    implementation "io.github.junkfood02.youtubedl-android:aria2c:${ytdlpVer}"`
    );
  } else if (!s.includes('youtubedl-android:aria2c')) {
    s = s.replace(/dependencies\s*\{/, (m) => `${m}\n    implementation "io.github.junkfood02.youtubedl-android:aria2c:${ytdlpVer}"`);
  }
  if (!s.includes('androidx.work:work-runtime')) {
    s = s.replace(/dependencies\s*\{/, (m) => `${m}\n    implementation "androidx.work:work-runtime:2.9.0"`);
  }
  if (!s.includes('androidx.browser:browser')) {
    s = s.replace(/dependencies\s*\{/, (m) => `${m}\n    implementation "androidx.browser:browser:1.8.0"`);
  }
  if (!s.includes('androidx.documentfile:documentfile')) {
    s = s.replace(/dependencies\s*\{/, (m) => `${m}\n    implementation "androidx.documentfile:documentfile:1.0.1"`);
  }
  if (!s.includes('androidx.core:core-splashscreen')) {
    s = s.replace(/dependencies\s*\{/, (m) => `${m}\n    implementation "androidx.core:core-splashscreen:1.0.1"`);
  }
  return s;
});

// 4b. Patch styles.xml for dark splash screen (#070A10) with zero white flash
edit(path.join(resDir, 'values', 'styles.xml'), (s) => {
  if (!s.includes('windowSplashScreenBackground')) {
    s = s.replace(
      /<style name="AppTheme\.NoActionBarLaunch"[^>]*>[\s\S]*?<\/style>/,
      `<style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">\n` +
      `        <item name="windowSplashScreenBackground">#070A10</item>\n` +
      `        <item name="windowSplashScreenAnimatedIcon">@mipmap/ic_launcher</item>\n` +
      `        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>\n` +
      `        <item name="android:background">#070A10</item>\n` +
      `    </style>`
    );
  }
  if (!s.includes('android:windowBackground')) {
    s = s.replace(
      /<style name="AppTheme\.NoActionBar"[^>]*>/,
      `$&\n        <item name="android:windowBackground">#070A10</item>`
    );
  }
  return s;
});

// 5. Patch android/variables.gradle
edit(path.join(androidDir, 'variables.gradle'), (s) => {
  s = s.replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 29');
  s = s.replace(/compileSdkVersion\s*=\s*\d+/, 'compileSdkVersion = 34');
  s = s.replace(/targetSdkVersion\s*=\s*\d+/, 'targetSdkVersion = 34');
  return s;
});

// 6. Patch AndroidManifest.xml (permissions, FileProvider, ForegroundService, TileService, Receiver, Share Intent, Shortcuts)
const manifestPath = path.join(mainDir, 'AndroidManifest.xml');
edit(manifestPath, (s) => {
  const perms = [
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.WAKE_LOCK',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
    'android.permission.SCHEDULE_EXACT_ALARM',
    'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
    'android.permission.REQUEST_INSTALL_PACKAGES',
  ];
  for (const p of perms) {
    if (!s.includes(p)) {
      s = s.replace('<application', `<uses-permission android:name="${p}" />\n\n    <application`);
    }
  }
  if (!s.includes('com.google.android.youtube')) {
    const queries =
      `    <queries>\n` +
      `        <package android:name="com.google.android.youtube" />\n` +
      `        <package android:name="com.google.android.apps.youtube.music" />\n` +
      `    </queries>\n\n    <application`;
    s = s.replace('<application', queries);
  }
  if (!s.includes('android:extractNativeLibs')) {
    s = s.replace('<application', '<application\n        android:extractNativeLibs="true"');
  }

  // Ensure MainActivity handles ACTION_SEND and shortcuts
  if (!s.includes('android.intent.action.SEND')) {
    s = s.replace(
      /<\/activity>/,
      `            <intent-filter>\n` +
      `                <action android:name="android.intent.action.SEND" />\n` +
      `                <category android:name="android.intent.category.DEFAULT" />\n` +
      `                <data android:mimeType="text/plain" />\n` +
      `            </intent-filter>\n` +
      `            <meta-data\n` +
      `                android:name="android.app.shortcuts"\n` +
      `                android:resource="@xml/shortcuts" />\n` +
      `        </activity>`
    );
  }

  // Register Services & Receiver inside <application>
  if (!s.includes('DownloadForegroundService')) {
    const components =
      `\n        <service\n` +
      `            android:name=".DownloadForegroundService"\n` +
      `            android:exported="false"\n` +
      `            android:foregroundServiceType="dataSync" />\n\n` +
      `        <service\n` +
      `            android:name=".QuickSettingsTileService"\n` +
      `            android:exported="true"\n` +
      `            android:icon="@mipmap/ic_launcher"\n` +
      `            android:label="StreamVault"\n` +
      `            android:permission="android.permission.BIND_QUICK_SETTINGS_TILE">\n` +
      `            <intent-filter>\n` +
      `                <action android:name="android.service.quicksettings.action.QS_TILE" />\n` +
      `            </intent-filter>\n` +
      `        </service>\n\n` +
      `        <receiver\n` +
      `            android:name=".NotificationActionReceiver"\n` +
      `            android:exported="false" />\n`;
    s = s.replace('</application>', `${components}    </application>`);
  }

  if (!s.includes('YouTubeLoginActivity')) {
    const ytAct =
      `\n        <activity\n` +
      `            android:name=".YouTubeLoginActivity"\n` +
      `            android:exported="false"\n` +
      `            android:theme="@style/AppTheme"\n` +
      `            android:configChanges="orientation|screenSize|keyboardHidden" />\n`;
    s = s.replace('</application>', `${ytAct}    </application>`);
  }

  return s;
});

console.log('StreamVault Android native patch applied cleanly.');
