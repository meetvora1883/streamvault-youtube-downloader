/* Prepares the Android project. Used by 4_build_apk_no_studio.bat and the GitHub workflow.
     node prepare-android.js web      -> builds ./www from src/ui + src/assets
     node prepare-android.js native   -> delegates native setup to patch_android.js */
const fs = require('fs'), path = require('path');
const here = __dirname, ui = path.join(here, '..', '..', 'ui'), assets = path.join(here, '..', '..', 'assets');
const phase = process.argv[2];

function web() {
  const www = path.join(here, 'www');
  fs.rmSync(www, { recursive: true, force: true });
  fs.cpSync(ui, www, { recursive: true });
  fs.cpSync(assets, path.join(www, 'assets'), { recursive: true });
  const idx = path.join(www, 'index.html');
  fs.writeFileSync(idx, fs.readFileSync(idx, 'utf8').replace(/\.\.\/assets\//g, 'assets/'));
  console.log('web assets ready');
}

function native() {
  require('./patch_android.js');
}

({ web, native }[phase] || (() => { console.error('usage: node prepare-android.js web|native'); process.exit(1); }))();
