# Changelog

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
