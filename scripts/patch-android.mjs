// يشتغل بعد "cap add android": يضيف إذن الكاميرا، ويثبّت مفتاح التوقيع، ويرفع رقم الإصدار
import fs from 'fs';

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

const gradlePath = 'android/app/build.gradle';
let g = fs.readFileSync(gradlePath, 'utf8');
const run = process.env.GITHUB_RUN_NUMBER || '1';
g = g.replace(/versionCode\s+\d+/, `versionCode ${run}`);
g = g.replace(/versionName\s+"[^"]*"/, `versionName "1.0.${run}"`);
g += `

android {
    signingConfigs {
        guard {
            storeFile file('../../guard.keystore')
            storePassword 'guard123'
            keyAlias 'guard'
            keyPassword 'guard123'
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
