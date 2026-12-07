/* Prepares the Android project. Used by 4_build_apk_no_studio.bat and the GitHub workflow.
     node prepare-android.js web      -> builds ./www from src/ui + src/assets
     node prepare-android.js native   -> adds the on-phone engine to the generated ./android project (safe to repeat) */
const fs = require('fs'), path = require('path');
const here = __dirname, ui = path.join(here, '..', '..', 'ui'), assets = path.join(here, '..', '..', 'assets');
const phase = process.argv[2];

function web() {
  const www = path.join(here, 'www'); fs.rmSync(www, { recursive: true, force: true });
  fs.cpSync(ui, www, { recursive: true }); fs.cpSync(assets, path.join(www, 'assets'), { recursive: true });
  const idx = path.join(www, 'index.html'); fs.writeFileSync(idx, fs.readFileSync(idx, 'utf8').replace(/\.\.\/assets\//g, 'assets/'));
  console.log('web assets ready');
}

function edit(file, fn) { const s = fs.readFileSync(file, 'utf8'); const n = fn(s); if (n !== s) fs.writeFileSync(file, n); }

function native() {
  const app = path.join(here, 'android', 'app');
  if (!fs.existsSync(app)) throw new Error('android project not found. Run "npx cap add android" first.');
  const pkgDir = path.join(app, 'src', 'main', 'java', 'com', 'studio', 'ytdlp', 'pro'); fs.mkdirSync(pkgDir, { recursive: true });
  for (const f of ['MainActivity.java', 'StudioEngine.java']) fs.copyFileSync(path.join(here, 'native', f), path.join(pkgDir, f));

  edit(path.join(app, 'build.gradle'), (s) => {
    if (s.includes('// studio-engine')) return s;
    s = s.replace(/android\s*\{/, (m) => `${m}\n    // studio-engine: yt-dlp ships native binaries that must be extracted at install time\n    packagingOptions { jniLibs { useLegacyPackaging = true } }`);
    s = s.replace(/defaultConfig\s*\{/, (m) => `${m}\n        ndk { abiFilters 'arm64-v8a', 'armeabi-v7a' }`);
    s = s.replace(/dependencies\s*\{/, (m) => `${m}\n    implementation "io.github.junkfood02.youtubedl-android:library:${process.env.YTDLP_ANDROID_VERSION || '0.17.2'}"\n    implementation "io.github.junkfood02.youtubedl-android:ffmpeg:${process.env.YTDLP_ANDROID_VERSION || '0.17.2'}"`);
    return s;
  });
  const vars = path.join(here, 'android', 'variables.gradle');
  edit(vars, (s) => s.replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 29'));
  edit(path.join(app, 'src', 'main', 'AndroidManifest.xml'), (s) => s.includes('extractNativeLibs') ? s : s.replace('<application', '<application\n        android:extractNativeLibs="true"'));
  console.log('native engine installed into android project');
}

({ web, native }[phase] || (() => { console.error('usage: node prepare-android.js web|native'); process.exit(1); }))();
