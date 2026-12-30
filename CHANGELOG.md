# Changelog

## 0.1.3 — 2026-12-30

- Added screenshots of the panel and of a search to the README.
- Corrected the version in the install example and the test count.

## 0.1.2 — 2026-12-28

- Renamed the extension to **Claude Code Session Search**.

## 0.1.1 — 2026-12-28

First version.

- Search the full text of every local Claude Code session from the sidebar.
- Several words match sessions containing all of them; `"quoted words"` match an exact phrase.
- Terms match whole words, so `divi` does not find "divider" or "divide". A common
  ending is allowed (`redirect` finds "redirects"), and `divi*`, `*divi` or `*divi*`
  ask for a looser match.
- Filter by project and by date.
- Results show the title, the matching text, the project and the date.
- Click a result to open the conversation in an editor tab, scrolled to the match.
- Copy button on every code block.
- Resume a session in a terminal in its own project folder.
- Refresh by hand, and automatically while the panel is visible.
