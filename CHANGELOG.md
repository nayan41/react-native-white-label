# Changelog

## 0.4.0

- `apply` now connects Android and iOS itself the first time: `build.gradle`, `app_name`, the Xcode project and `Info.plist`. Apps with product flavors or several iOS app targets keep their build settings and get a warning.
- `apply` warns when no brand has the app's previous ID, and when `google-services.json` does not cover the brand.
- `validate` and `apply --dry-run` list the native files that will be connected.
- Node API: `connectNative` replaces `setupWarnings`.

## 0.3.0

- `init` can be run again to add brands. It never changes existing ones, and lists what a new brand still needs to match them.
- `init` fills in a brand folder that has no `brand.json`.
- Node API: added `existingBrands`. `initBrands` with a list adds to an existing project. Removed `requireNoBrands`.

## 0.2.0

- `init` now asks for your brands and creates nothing until you confirm, instead of creating `brand-a` and `brand-b`.
- `init "Brand One" "Brand Two"` creates those brands without asking. Scripts and CI must now name the brands.
- `initBrands` in the Node API accepts a list of brands.

## 0.1.1

- Rewrote the README as a step-by-step guide.
- `init` now creates example brands named `brand-a` and `brand-b`.
- `init` now respects `brandsDir` in `white-label.config.json`.
- `validate` now lists every brand file that would overwrite a generated file, not just the first.
- `validate` now finds a leftover `app_name` whatever the order of its attributes.
- Fixed absolute paths in `white-label.config.json` being written to the wrong folder.
- Fixed setting names such as `constructor` being accepted.
- Added `validateBrands` to the Node API.

## 0.1.0

First release: `init`, `list`, `validate`, `apply` and `check`.
