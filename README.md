<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/mybalance-logo-dark.svg">
    <img src="brand/mybalance-logo-light.svg" alt="RTDN myBalance €" width="420">
  </picture>
</p>

# myBalance

A personal income and spending tracker in euros (with a BGN equivalent), in one web page.
Live at **https://rootdeyan.github.io/myBalance/**.

## Where your data lives

- Everything is stored in your browser's `localStorage` on the device you use. There is no server, account or sync.
- Clearing the browser's site data deletes it. **Download a backup regularly.**
- The page loads nothing from other sites: the Roboto font is served from this repository (`fonts/`).
- The data on the device is **not encrypted**. Anyone who can open your browser can see it.

## What it does

- Income, salary, spending and savings entries per month; each month carries its balance into the next.
- "You can spend today": money per day until payday, after monthly payments still due.
- Monthly payments posted automatically on their day (each one once per month).
- Savings goals with progress and an estimated finish date.
- Quick-add chips from your most used entries; day filter on the list.
- English, Bulgarian and Italian; light and dark theme.

## Backups

Settings → **Download backup**:

| Format | Contains | Restorable |
|---|---|---|
| Full (.json) | entries, monthly payments, goals, theme, language | yes |
| Password-protected (.json) | the same, encrypted (AES-256-GCM, key from PBKDF2-SHA-256, 600 000 iterations, browser Web Crypto) | yes, with the password. A forgotten password cannot be recovered |
| Readable (.txt) | entries only | yes (old .txt backups too) |
| Spreadsheet (.csv) | entries only, `;`-separated, comma decimals | no |

**Upload backup** shows what the file holds (entries, duplicates, unreadable lines) and asks **Merge** (adds only what is missing) or **Replace**.
Before every Merge, Replace, copy restore or data update, a **safety copy** of the current data is saved in the browser; the newest 3 are kept under Settings → **Safety copies**. If the safety copy cannot be saved, nothing is changed.

## How amounts are calculated

- Sums are done in whole cents, so `0.10 + 0.20` is exactly `0.30`.
- Balance of a month = carried over + income − spent − saved. Money moved to savings is not counted as spending.
- After any add, edit, delete, undo or restore, every month from the first is recalculated, including months the app was never opened in and across year changes.
- If saving fails (for example storage is full), the change is undone and an error is shown.
- If the app is open in two tabs, a change in one updates the other.

## Files

- `index.html`: the app (UI).
- `core.js`: money logic, data checks, backup formats, encryption. No UI.
- `tests/core.test.mjs`: tests for `core.js`, with made-up data only.
- `fonts/`: Roboto (SIL Open Font License 1.1, see `fonts/OFL.txt`).
- `brand/`: logo files.

## Tests

Needs Node.js 18 or newer, nothing to install:

```bash
node --test tests/*.test.mjs
```

The tests cover `core.js` only. The UI is checked by hand in a browser.

## Not included

No bank connection, no cloud sync, no PIN lock (a PIN would not protect the unencrypted data on the device).
