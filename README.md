# React Native White Label

Build many white-label React Native apps from one codebase, and **fail CI when a build mixes two brands**.

Each brand is a folder. One command switches the app name, app IDs, colors, icons, Firebase files and typed app settings. Another checks that the project is fully on that brand before you build.

```console
$ npx react-native-white-label apply acme
wrote android/brand.properties
wrote android/app/src/main/res/values/brand.xml
wrote ios/Brand.xcconfig
wrote src/brand.generated.ts
Now on acme

$ npx react-native-white-label check globex
Project does not match globex:
  different  android/brand.properties
  different  android/app/src/main/res/values/brand.xml
  different  ios/Brand.xcconfig
  different  src/brand.generated.ts
```

- **Catches the classic white-label mistakes.** If one brand has an icon, color or setting that another lacks, `validate` fails and names it.
- **Doesn't rewrite your native projects.** It writes four small files that Gradle, Xcode and your app read.
- **No runtime dependencies.** Works with any bare React Native app. Needs Node 22 or newer.

> **Status: early (0.x).** Automated tests cover the CLI and the files it writes. Please open an issue if the native setup below doesn't work for your project.

## Install

```sh
npm install --save-dev react-native-white-label
npx react-native-white-label init
```

## Describe your brands

```text
brands/
  _base/
    brand.json        defaults shared by every brand (optional)
    files/            files shared by every brand (optional)
  acme/
    brand.json
    files/            copied over the project, keeping the same paths
      android/app/google-services.json
      android/app/src/main/res/mipmap-xxhdpi/ic_launcher.png
  globex/
    brand.json
    files/...
```

`brands/acme/brand.json`:

```json
{
  "displayName": "Acme",
  "android": { "applicationId": "com.example.acme" },
  "ios": { "bundleId": "com.example.acme" },
  "colors": { "primary": "#1F6FEB" },
  "config": { "apiUrl": "https://acme.example.com", "features": { "payments": true } }
}
```

Objects are merged over `_base/brand.json` key by key. Arrays and other values are replaced.

Every brand must end up with the same files, colors and `config` keys. That is what stops one brand's icon from staying behind when you switch. Put shared defaults in `_base`.

> `config` is compiled into your app, where anyone can read it. Never put secrets in it.

## Connect the native projects (once)

### Android

In `android/app/build.gradle`:

```groovy
def brand = new Properties()
rootProject.file("brand.properties").withInputStream { brand.load(it) }

android {
    defaultConfig {
        applicationId brand.getProperty("applicationId")
    }
}
```

Leave `namespace` as it is. Then delete `app_name` from `res/values/strings.xml`, because `brand.xml` now defines it. Colors are available as `@color/brand_primary`.

### iOS

1. Run `apply` once, then add `ios/Brand.xcconfig` to the project in Xcode without ticking any target.
2. Select the **project** (not the target) → Info → Configurations. Choose `Brand` on the project row for Debug and Release. CocoaPods uses the target row, so leave that alone.
3. In the **target's** Build Settings, set Product Bundle Identifier to `$(BRAND_BUNDLE_ID)`.
4. In `Info.plist`, set `CFBundleDisplayName` to `$(BRAND_DISPLAY_NAME)`.

### App code

```tsx
import { brand } from './brand.generated';

<Button color={brand.colors.primary} title={`Welcome to ${brand.displayName}`} />
```

## Use it in CI

```sh
npx react-native-white-label validate
npx react-native-white-label apply "$BRAND"
# ...install pods, run code generation...
npx react-native-white-label check "$BRAND"   # exits 1 if anything drifted
```

## Commands

| Command | What it does |
| --- | --- |
| `init` | Create a starter `brands/` folder |
| `list` | List brands and mark the current one |
| `validate` | Check every brand, compare them, and warn about unfinished native setup |
| `apply <brand>` | Switch brand. `--dry-run` only shows the changes |
| `check <brand>` | Exit 1 unless every file matches |

`--cwd <dir>` runs any command in another folder.

`apply` overwrites files listed in a brand's `files/` folder. Commit your work first, and edit the copy in `brands/`, not the one in the project.

## Settings

Optional `white-label.config.json` in the project root, shown with its defaults:

```json
{
  "brandsDir": "brands",
  "androidDir": "android",
  "iosDir": "ios",
  "outputModule": "src/brand.generated.ts"
}
```

For a JavaScript app, use an `outputModule` ending in `.js`.

## Use from Node

```js
import { loadProject, applyBrand, checkBrand } from 'react-native-white-label';

const project = loadProject(process.cwd());
applyBrand(project, 'acme');
console.log(checkBrand(project, 'acme')); // []
```

## Not included

It doesn't generate icons, sign or upload builds, or install two brands from one Gradle build. For the last one, use product flavors and Xcode schemes.

## Contributing

Issues and pull requests are welcome. Run `npm install`, then `npm test`.

## License

[MIT](./LICENSE) © Nayan Patel
