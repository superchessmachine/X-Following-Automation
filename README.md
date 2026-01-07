# X Following Automation

Tiny toolset that lets you export everyone you follow on X (Twitter) and either unfollow all of them or generate a targeted keep/drop script.

## Requirements
- Chromium-based browser to run the console snippets (tested on Chrome + Edge).
- Node.js 16+ only when using the snippet generator CLI.

## Scripts
| Path | What it does |
| --- | --- |
| `scripts/following_export.js` | Scrolls the Following list, de-duplicates every handle it sees, and downloads `following_usernames.csv`. |
| `scripts/unfollow_everyone_console.js` | Console-only snippet that unfollows every account currently in the Following view (includes throttled scrolling + confirmations). |
| `scripts/generate_unfollow_snippet.js` | CLI that turns a CSV of handles into a ready-to-paste console snippet that either drops or keeps that list. |

`private_examples/` stays git-ignored so you can stash your own exports without leaking them.

## Usage
### Export (recommended)
1. Visit <https://twitter.com/following>.
2. Open DevTools → Console and paste `scripts/following_export.js`.
3. Let it finish scrolling; it downloads `following_usernames.csv` automatically.

### Unfollow everyone
1. Scroll to the top of the Following tab.
2. Paste `scripts/unfollow_everyone_console.js` into the console and let it run.

### Generate a targeted snippet
```bash
node scripts/generate_unfollow_snippet.js --csv following_usernames.csv --mode drop > unfollow_selected.js
# or keep only the CSV handles:
node scripts/generate_unfollow_snippet.js --csv following_usernames.csv --mode keep > unfollow_everyone_else.js
```
Open the resulting file, copy everything, and paste it into the Following page console.

> ⚠️ Run everything on a throwaway account first. High-volume unfollowing can trip rate limits or temporary locks.
