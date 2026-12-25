# React Native White Label

[![npm](https://img.shields.io/npm/v/react-native-white-label)](https://www.npmjs.com/package/react-native-white-label)
[![CI](https://github.com/nayan41/react-native-white-label/actions/workflows/ci.yml/badge.svg)](https://github.com/nayan41/react-native-white-label/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/react-native-white-label)](./LICENSE)

Build many branded apps from one React Native codebase, and **fail CI when a build mixes two brands**.

A white-label app is one product released under several brands, each with its own name, app IDs, colors, icons, Firebase files and settings. This tool keeps each brand in its own folder and switches the whole project with one command:

```sh
npx react-native-white-label apply brand-a   # the project is now Brand A
npx react-native-white-label apply brand-b   # the project is now Brand B
```

`brand-a` and `brand-b` are placeholders used throughout this guide. Replace them with your own brand names.

- **Catches missing pieces.** If one brand has an icon, color or setting that another lacks, `validate` names it.
- **Leaves your native projects alone.** You connect Gradle and Xcode once. After that, it only writes four small generated files and copies your brand's own files.
- **No runtime dependencies.**

**Contents:** [Quick start](#quick-start) · [Everyday use](#everyday-use) · [Icons and Firebase](#icons-firebase-and-other-files) · [CI](#use-it-in-ci) · [Commands](#commands) · [brand.json](#brandjson-reference) · [Troubleshooting](#troubleshooting)

> **Status: early (0.x).** Automated tests cover the CLI and the files it writes, not full Gradle or Xcode builds. Please [open an issue](https://github.com/nayan41/react-native-white-label/issues) if a setup step doesn't work for your project.

## Before you start

You need:

- Node 22 or newer
- A React Native project with its own `android/` and `ios/` folders. Expo projects that regenerate those folders with `prebuild` are not supported, because the setup below would be lost.

Commit your work first, so you can review every change with `git diff`.

## Quick start

Run every command from your React Native project's root folder.

### Step 1: Install

```sh
npm install --save-dev react-native-white-label
npx react-native-white-label init
```

`init` asks for each brand and creates nothing until you confirm. Press Enter to accept the value in brackets:

```console
App name: Brand A
  Folder name (brand-a):
  Android application ID (com.example.branda):
  iOS bundle ID (com.example.branda):
Another app name (press Enter to finish): Brand B
  Folder name (brand-b):
  Android application ID (com.example.brandb):
  iOS bundle ID (com.example.brandb):
Another app name (press Enter to finish):
Create brand-a, brand-b? (Y/n): y
```

You get one folder per brand, plus a `_base` folder for shared defaults:

```text
brands/
  _base/brand.json
  brand-a/brand.json
  brand-b/brand.json
```

To skip the questions, name the brands: `npx react-native-white-label init "Brand A" "Brand B"`. That uses the suggested values, so replace the `com.example` IDs afterwards.

### Step 2: Describe your brands

Edit each `brand.json` to add its colors and settings. Folder names use lowercase letters, digits, `-` and `_`. Android app IDs can't contain `-`, so the examples use `com.example.branda`.

`brands/brand-a/brand.json`:

```json
{
  "displayName": "Brand A",
  "android": { "applicationId": "com.example.branda" },
  "ios": { "bundleId": "com.example.branda" },
  "colors": { "primary": "#1F6FEB" },
  "config": { "apiUrl": "https://brand-a.example.com" }
}
```

Put values that brands share in `brands/_base/brand.json`. A brand only needs to list what is different.

Check your work. This finds every missing or invalid value:

```sh
npx react-native-white-label validate
```

It also lists the native files that `apply` will connect in the next step.

### Step 3: Apply a brand

```console
$ npx react-native-white-label apply brand-a
wrote android/brand.properties
wrote android/app/src/main/res/values/brand.xml
wrote ios/Brand.xcconfig
wrote src/brand.generated.ts
Now on brand-a
```

The first time, `apply` also connects your native projects to these files:

| File | Change |
| --- | --- |
| `android/app/build.gradle` or `.kts` | Reads `applicationId` from `brand.properties` |
| `android/app/src/main/res/values*/` | Removes `app_name`, because `brand.xml` defines it now |
| `ios/YourApp.xcodeproj` | Uses `Brand.xcconfig` for the bundle ID and display name |
| `ios/YourApp/Info.plist` | Takes the display name from the brand |

Commit your work first, then review these changes with `git diff` and commit them. You can preview them with `apply brand-a --dry-run`.

If no brand has the ID your app used before, `apply` tells you. Run `init` again to keep that app as a brand.

`apply` leaves a platform's build settings alone when it can't change them safely, for example if you already have `productFlavors` or several iOS app targets. It then prints a warning, and you can connect that platform by hand:

<details>
<summary>Connect Android by hand</summary>

**1.** Open `android/app/build.gradle`. Add the two `brand` lines above `android {`, and replace your `applicationId` line:

```groovy
def brand = new Properties()
rootProject.file("brand.properties").withInputStream { brand.load(it) }

android {
    defaultConfig {
        applicationId brand.getProperty("applicationId")
    }
}
```

Keep everything else in the file, including `namespace`.

<details>
<summary>Using Kotlin (<code>build.gradle.kts</code>)?</summary>

```kotlin
import java.util.Properties // at the very top of the file

val brand = Properties().apply {
    rootProject.file("brand.properties").inputStream().use { load(it) }
}

android {
    defaultConfig {
        applicationId = brand.getProperty("applicationId")
    }
}
```

</details>

**2.** Open `android/app/src/main/res/values/strings.xml` and delete the `app_name` line. The generated `brand.xml` defines it now, and having both breaks the build.

</details>

<details>
<summary>Connect iOS by hand</summary>

**1.** Open `ios/YourApp.xcworkspace` in Xcode. Drag `ios/Brand.xcconfig` into the file list on the left, and leave every target **unticked**.

**2.** Click the blue project icon, then select your app under **PROJECT** (not TARGETS). In **Info → Configurations**, open Debug and Release, and choose `Brand` on the **project** row of each. Leave the target rows alone, because CocoaPods uses them.

**3.** Select your app under **TARGETS**. In **Build Settings**, search for `Product Bundle Identifier` and set it to:

```text
$(BRAND_BUNDLE_ID)
```

**4.** Open `ios/YourApp/Info.plist` and set the display name:

```xml
<key>CFBundleDisplayName</key>
<string>$(BRAND_DISPLAY_NAME)</string>
```

</details>

### Step 4: Use the brand in your app

Import the generated file. From `App.tsx` in the project root:

```tsx
import { Button, Text, View } from 'react-native';
import { brand } from './src/brand.generated';

export default function App() {
  return (
    <View>
      <Text>Welcome to {brand.displayName}</Text>
      <Button title="Continue" color={brand.colors.primary} onPress={() => {}} />
    </View>
  );
}
```

`brand` contains `id`, `displayName`, `colors` and `config`, all typed. For example, `brand.config.apiUrl`.

Keep the `name` in `app.json` the same for every brand. React Native uses it to start your app; it isn't the name users see.

### Step 5: Run it

```sh
npx react-native run-android --appId com.example.branda
npx react-native run-ios
```

On Android, `--appId` tells React Native which app to open after installing. Use the brand's own `applicationId`.

You're done. To see another brand, apply it and run the app again.

## Everyday use

**Switch brand**, then rebuild the app. Reloading JavaScript isn't enough, because the name, icon and IDs are native:

```sh
npx react-native-white-label apply brand-b
```

**See which brand you're on:**

```console
$ npx react-native-white-label list
  brand-a  Brand A
* brand-b  Brand B
```

**Add a brand:** run `init` again. It asks only for the new brand and never changes the ones you have:

```sh
npx react-native-white-label init
```

If your other brands have their own icons, colors or settings, `init` lists what the new one still needs. Add those, then run `validate`.

**Shorter commands:** add these to `scripts` in your `package.json`, then run `npm run brand:apply brand-a`:

```json
{
  "scripts": {
    "brand:apply": "react-native-white-label apply",
    "brand:validate": "react-native-white-label validate"
  }
}
```

**What to commit:** commit the `brands/` folder, and the generated files for one default brand so that a fresh clone builds. Don't edit generated or copied files directly, because the next `apply` overwrites them. Edit `brands/` instead.

## Icons, Firebase and other files

Put any file that changes per brand in that brand's `files/` folder, using **the same path it has in your project**. `apply` copies it into place:

```text
brands/brand-a/files/
  android/app/google-services.json
  android/app/src/main/res/mipmap-xxhdpi/ic_launcher.png
  ios/YourApp/GoogleService-Info.plist
  ios/YourApp/Images.xcassets/AppIcon.appiconset/Contents.json
  ios/YourApp/Images.xcassets/AppIcon.appiconset/icon-1024.png
  src/assets/logo.png
```

**Every brand must have the same list of files.** Otherwise, switching could leave the previous brand's icon behind. Put a file that all brands can share in `brands/_base/files/`; a brand can still replace it with its own copy.

## Use it in CI

```sh
npx react-native-white-label validate
npx react-native-white-label apply "$BRAND"

# install pods, run code generation and so on

npx react-native-white-label check "$BRAND"
```

Run `check` right before you build. If any file doesn't belong to the brand, it lists the file and exits with code 1, which stops the build:

```console
$ npx react-native-white-label check brand-a
Project does not match brand-a:
  different  android/app/google-services.json
```

## Commands

| Command | What it does |
| --- | --- |
| `init` | Ask for your brands and create them. Run it again to add more |
| `init <name...>` | Create brands with these app names without asking |
| `list` | List brands and mark the current one with `*` |
| `validate` | Check every brand, compare them, and list native files `apply` will connect |
| `apply <brand>` | Switch the project to a brand. The first time, also connects Android and iOS |
| `apply <brand> --dry-run` | Show what would change without writing anything |
| `check <brand>` | Exit with code 1 unless every file matches the brand |

Add `--cwd <dir>` to run a command for a project in another folder, such as an app in a monorepo.

## brand.json reference

| Key | Required | Notes |
| --- | --- | --- |
| `displayName` | Yes | The name under the app icon |
| `android.applicationId` | Yes | Must be different for each brand |
| `ios.bundleId` | Yes | Must be different for each brand |
| `colors` | No | camelCase names, with `#RGB`, `#RRGGBB` or `#RRGGBBAA` values |
| `config` | No | Any JSON your app needs, such as URLs and feature flags |

- **Shared defaults:** each brand is merged over `_base/brand.json`. Objects merge key by key; arrays and other values are replaced.
- **Same keys everywhere:** after merging, every brand must have the same `colors` and `config` keys, and each `config` value must have the same type.
- **Colors in Android XML:** `primary` becomes `@color/brand_primary`, and `onPrimary` becomes `@color/brand_on_primary`.

> **Never put secrets in `config`.** It is compiled into your app, where anyone can read it.

## Change the default paths

Most projects don't need this. To use other folders, create `white-label.config.json` in the project root. These are the defaults:

```json
{
  "brandsDir": "brands",
  "androidDir": "android",
  "iosDir": "ios",
  "outputModule": "src/brand.generated.ts"
}
```

For a JavaScript app, use an `outputModule` ending in `.js`.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `...: brand.json is missing` | Add a `brand.json` to that folder, or delete the folder if it isn't a brand |
| `unknown brand "..."` | Use a folder name from `brands/`. `npx react-native-white-label list` shows them |
| `file "..." is missing, but brand-a has it` | Add that file to the brand that is named first, or put a shared copy in `_base/files/` |
| `color "..."` or `config key "..." is missing` | Add it to that brand, or put a default in `_base/brand.json` |
| Android: duplicate resource `app_name` | Run `apply <brand>` again; it removes `app_name` from your own files |
| Android: `brand.properties` not found | Run `apply <brand>` before building |
| Android: the app installs but doesn't open | Pass the brand's ID: `run-android --appId <applicationId>` |
| iOS: the name or bundle ID doesn't change | Check that `Brand` is selected on the **project** row for Debug and Release (step 3, "Connect iOS by hand") |
| The old icon or name still shows | Rebuild the app. If it's still there, delete the app from the device and install it again |
| `check` fails right after `apply` | Something changed a file in between. Run `apply` again, and look for a script that edits the listed file |
| `EBADENGINE` warning | Upgrade to Node 22 or newer |

## Use from Node

```js
import { loadProject, applyBrand, checkBrand } from 'react-native-white-label';

const project = loadProject(process.cwd());
applyBrand(project, 'brand-a');
console.log(checkBrand(project, 'brand-a')); // [] means everything matches
```

## Not included

It doesn't generate icons, sign or upload builds, or build two brands at the same time from one checkout. For the last one, use Gradle product flavors and Xcode schemes.

## Contributing

Issues and pull requests are welcome. Run `npm install`, then `npm test`.

## License

[MIT](./LICENSE) © Nayan Patel
