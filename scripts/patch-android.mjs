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

// أيقونة التطبيق: صور جاهزة لكل كثافة شاشة تنكتب فوق أيقونات Capacitor الافتراضية
// (لازم تكون في مجلدات mipmap-*dpi نفسها، لأن أندرويد يفضّلها على أي مجلد ثاني)
const iconRes = path.resolve('resources/android/res');
if (!fs.existsSync(path.join(iconRes, 'mipmap-xxxhdpi', 'ic_launcher.png'))) throw new Error(`Missing app icons in ${iconRes}`);
fs.cpSync(iconRes, path.resolve('android/app/src/main/res'), { recursive: true });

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
