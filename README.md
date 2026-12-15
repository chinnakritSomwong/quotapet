# น้องโควตา (QuotaPet)

<img src="assets/icon.png" width="96" alt="">

**Your Claude plan usage, as a pet.** A small pet (a dog, cat, rabbit, hamster or bird: you choose) lives in your menu bar or system tray and on your desktop. It gets tired as your 5-hour limit runs down, its pile of work grows with the weekly limit, and it types along while Claude works, raises a paw when Claude is waiting for you, and jumps when Claude is done.

macOS 13+ (Apple Silicon) and Windows 10/11. The interface is in Thai. [อ่านภาษาไทย](README.th.md)

> QuotaPet is a community project. It is not made by, endorsed by or affiliated with Anthropic.

| The window | Choosing a pet | On the desktop |
| --- | --- | --- |
| ![The pet window with 5-hour and weekly usage bars](docs/window.png) | ![The breed picker](docs/pick.png) | ![The pet on the desktop with a speech bubble](docs/desktop-pet.png) |

![All 36 breeds as menu bar icons](docs/breeds.png)

## Features

- 36 breeds of dog, cat, rabbit, hamster and bird, each thin, just right or chubby
- Tiredness follows the 5-hour limit, the pile of work follows the weekly limit; a warning before the 5-hour limit runs out, and a party when it resets
- Shows what Claude Code is doing: typing while it works, a raised paw while it waits for you, a jump when it finishes (needs the mod)
- Names and outfits, including a seasonal mode for Valentine's, Songkran, Christmas and New Year
- Throw it a ball; treats make it chubbier and ball games slimmer, and it drifts back to the build you picked
- Day and night scenes, made-up sounds (no recordings) and system notifications, each switchable

## Install

### Windows

1. Download `QuotaPet-win32-x64.zip` from [Releases](../../releases), unzip it anywhere, and open `QuotaPet.exe`.
2. The pet appears in the system tray (bottom right, maybe under the ^ arrow). Click it to open the window; right-click it for a menu. Hover for the percentage: Windows shows no text beside tray icons.
3. Tick "โชว์น้องบนจอ" to put the pet on the desktop. Drag it to move it; right-click it to change breed, outfit, build or size. Clicks on empty space pass through to the windows behind.

The build is not code-signed, so SmartScreen may warn the first time: choose *More info* > *Run anyway*. It does not start with Windows; to make it, put a shortcut to `QuotaPet.exe` in `shell:startup`.

### macOS

Download `QuotaPet-macos-arm64.zip` from [Releases](../../releases), unzip it and drag `QuotaPet.app` to Applications, or build it (below). The app is signed ad hoc, not notarized: if macOS blocks it the first time, allow it in System Settings > Privacy & Security.

### The Claude Code mod (optional)

The apps check your usage themselves through a signed-in Claude CLI, so they work without the mod. The mod adds live updates and Claude's busy/waiting/done state.

Copy the `quotapet-usage` folder (in this repository, or `quotapet-usage.zip` from Releases) to:

- macOS: `~/.claude/skills/quotapet-usage`
- Windows: `%USERPROFILE%\.claude\skills\quotapet-usage`

It needs a Claude Code version with the `session.state` event (2.1.345 has it; 2.1.326 does not). Run `claude update` if `claude plugin validate` rejects it.

### Check your download

Download only from this repository's [Releases](../../releases). Every file there is built by GitHub Actions from the tagged commit, never on someone's own computer, and comes with a SHA-256 checksum and a build attestation that ties it to that commit.

```sh
# The attestation (needs the GitHub CLI): says which repository, workflow and commit built the file
gh attestation verify QuotaPet-win32-x64.zip --repo chinnakritSomwong/quotapet

# The checksum: compare with the line for the file in SHA256SUMS.txt
shasum -a 256 QuotaPet-macos-arm64.zip                    # macOS
Get-FileHash QuotaPet-win32-x64.zip -Algorithm SHA256     # Windows PowerShell
```

Security problems: see [SECURITY.md](SECURITY.md).

## What leaves your machine

Nothing. The mod writes two kinds of files, only on this computer, and never any text of your chats:

- `limits.json`: the usage percentages and their reset times
- `sessions/<random>.json`: whether each session is busy, waiting or idle, and since when

They go to `~/Library/Application Support/QuotaPet` on macOS and `%USERPROFILE%\.quotapet` on Windows. (Not AppData: a packaged app such as the Claude desktop app can have its AppData writes redirected where other apps can't see them.)

To check usage, the apps run `claude -p /usage` with your existing sign-in; it sends no message to Claude. The "sign in again" button opens a terminal running `claude auth login`; the apps never see your credentials.

## Build

```sh
# macOS (needs Xcode Command Line Tools)
cd mac && ./build.sh            # builds mac/QuotaPet.app

# Windows (needs Node.js)
cd windows && npm install
npm start                       # run it
npm run package                 # builds dist/QuotaPet-win32-x64
```

To publish a release, push a tag: `git tag v1.0.0 && git push origin v1.0.0`. The `release` workflow builds both apps, checks them, and publishes them with checksums and attestations.

## Test

```sh
cd windows && npm test                         # the app's logic
cd windows && npm run check                    # pictures of real scenes in windows/out
mac/QuotaPet.app/Contents/MacOS/QuotaPet --check-features
mac/QuotaPet.app/Contents/MacOS/QuotaPet --check <dir>      # pictures, like npm run check
claude plugin test quotapet-usage              # the mod
```

## Layout

| Folder | What it is |
| --- | --- |
| `shared/pet.html` | The pet, its scenes and the window's interface, used by both apps. The breeds are the `PETS` table: add a row and rebuild. |
| `mac/` | The menu bar app (Swift, AppKit, WebKit) |
| `windows/` | The tray app (Electron); `core.js` is the logic, `main.js` the windows |
| `quotapet-usage/` | The Claude Code mod |
| `assets/` | The app icon, drawn by `windows/make-icon.js` (`npm run icon`) from the tray face |

## License

[MIT](LICENSE)
