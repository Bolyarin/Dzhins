# Dzhins (Джинс)

[Български](README.bg.md)

Dzhins is a desktop family tree app for Windows, with a Bulgarian and an English interface. A whole tree, with its photos and documents, is one `.dzhins` file on your computer. You can import and export everything with the GEDCOM standard, including the photos, through GEDZIP.

## Why "Dzhins"?

In Bulgarian, a _dzhins_ (джинс) is a family's nickname: the byname of a family line, passed down by inheritance from father to son. The author believes that this word for a family line comes from the Chirpan region (Чирпанско) of Bulgaria.

In the app you give a dzhins to the founder of a line, and his descendants in the male line get it automatically. The English interface calls it a "clan".

## Features

- **Charts:** family view, ancestors, descendants, hourglass, fan, the whole tree and a timeline.
- **People:** profiles with events, places, sources, notes, photos and documents; labels and family nicknames; dates in the Julian and Gregorian calendars.
- **Search** that understands both Latin and Cyrillic: "Ivan" finds "Иван".
- **Tools:** error check, duplicates and merging, relationship calculator, calendar, statistics and research tasks.
- **Reports and printing:** reports as PDF; charts as PDF, PNG and SVG.
- **GEDCOM:** imports 5.5, 5.5.1, 5.5.5, 7.0, GEDZIP and ZIP with photos; exports 5.5.1 and 7.0, with or without the files. An export can hide the data of living people.
- **Safe data:** every change is saved at once, with undo and automatic backups.

## Install

Windows 10/11 (x64) only.

1. Download the latest **`Dzhins_<version>_x64-setup.exe`** from [Releases](../../releases). It installs Dzhins only for you and needs no administrator rights. There is also an `.msi`.
2. The installer is not signed, so Windows may show "Windows protected your PC" (SmartScreen). Click **More info** and then **Run anyway**.
3. After the installation, a double click on a `.dzhins` file opens the tree in Dzhins.

There are no automatic updates: install the new version over the old one, and your trees stay. New trees go to `Documents\Dzhins`; you can change the folder in the settings.

## Privacy

The app does not connect to the internet; your data stays on your computer. There is no account and no telemetry. A link in a note opens in your browser, and only when you click it. If Windows has no WebView2, the installer downloads it from Microsoft.

The `.dzhins` files, the backups and the exports are not encrypted.

## Build from source

You need Node.js 24+, Rust (`stable-msvc`), Visual Studio Build Tools 2022 with the C++ components, and WebView2 (part of Windows 11).

```sh
npm ci                 # once, after cloning
npm run tauri dev      # run the app and reload it on changes
npm run tauri build    # build the installers (src-tauri/target/release/bundle)
```

Checks: `npm run lint`, `npm run typecheck` and `npm test`; `cargo clippy` and `cargo test` in `src-tauri`.

The [specification](docs/spec.md), the [plan](docs/plan.md) and more notes for developers in the [Bulgarian README](README.bg.md) are in Bulgarian.

## Contact

You can reach the author at [bolyarin3@gmail.com](mailto:bolyarin3@gmail.com).

## Licence

[MIT](LICENSE). The licences of the libraries and the font in the app are in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt). After a dependency changes, regenerate it with `npm ci` and `npm run notices` (this also needs Rust).

To report a vulnerability, see [SECURITY.md](SECURITY.md).
