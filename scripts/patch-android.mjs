// يشتغل بعد "cap add android": يضيف إذن الكاميرا، ويثبّت مفتاح التوقيع، ويرفع رقم الإصدار
import fs from 'fs';
import path from 'path';

const manifestPath = 'android/app/src/main/AndroidManifest.xml';
let m = fs.readFileSync(manifestPath, 'utf8');
if (!m.includes('android.permission.CAMERA')) {
  m = m.replace(
    '</manifest>',
    '    <uses-permission android:name="android.permission.CAMERA" />\n' +
      '    <uses-permission android:name="android.permission.VIBRATE" />\n' +
      '    <uses-feature android:name="android.hardware.camera" android:required="false" />\n</manifest>'
  );
  fs.writeFileSync(manifestPath, m);
}

// الكاميرا (CameraX + ML Kit) تحتاج أندرويد 7 أو أحدث
const varsPath = 'android/variables.gradle';
if (fs.existsSync(varsPath)) {
  let v = fs.readFileSync(varsPath, 'utf8');
  v = v.replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 24');
  fs.writeFileSync(varsPath, v);
}

const iconSource = path.resolve('resources/icons/icon-512.png');
if (!fs.existsSync(iconSource)) throw new Error(`Missing app icon: ${iconSource}`);
const resDir = path.resolve('android/app/src/main/res');
const mipmapDir = path.join(resDir, 'mipmap-nodpi');
const adaptiveDir = path.join(resDir, 'mipmap-anydpi-v26');
fs.mkdirSync(mipmapDir, { recursive: true });
fs.mkdirSync(adaptiveDir, { recursive: true });
for (const name of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
  fs.copyFileSync(iconSource, path.join(mipmapDir, name));
}
const adaptiveIcon = `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/guard_icon_background" />\n    <foreground android:drawable="@mipmap/ic_launcher_foreground" />\n</adaptive-icon>\n`;
for (const name of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
  fs.writeFileSync(path.join(adaptiveDir, name), adaptiveIcon);
}
const valuesDir = path.join(resDir, 'values');
fs.mkdirSync(valuesDir, { recursive: true });
fs.writeFileSync(path.join(valuesDir, 'guard_icon.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="guard_icon_background">#0B251D</color></resources>\n');

const gradlePath = 'android/app/build.gradle';
let g = fs.readFileSync(gradlePath, 'utf8');
const run = process.env.GITHUB_RUN_NUMBER || '1';
g = g.replace(/versionCode\s+\d+/, `versionCode ${run}`);
g = g.replace(/versionName\s+"[^"]*"/, `versionName "1.0.${run}"`);
g += `

android {
    signingConfigs {
        guard {
            // المفتاح وكلمة السر من أسرار GitHub (انظر README) — مو محفوظة في المستودع
            storeFile file(System.getenv('GUARD_KEYSTORE_PATH'))
            storePassword System.getenv('GUARD_KEYSTORE_PASSWORD')
            keyAlias 'guard'
            keyPassword System.getenv('GUARD_KEYSTORE_PASSWORD')
        }
    }
    buildTypes {
        debug { signingConfig signingConfigs.guard }
        release { signingConfig signingConfigs.guard }
    }
}
`;
fs.writeFileSync(gradlePath, g);
console.log('patched, versionCode =', run);
