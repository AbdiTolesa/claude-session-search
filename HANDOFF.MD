# Handoff: Session Search for Claude Code (unofficial VS Code extension)

## Status

**Version 1 is built and packaged.** 61 tests pass (`node --test test/`), and
`claude-session-search-0.1.1.vsix` (31 KB, no dependencies) is in this folder.
Not yet tried in the Extension Development Host — that needs someone at the
keyboard (<kbd>F5</kbd>).

## Goal

A free VS Code extension that searches the full text of the user's local Claude
Code sessions, across all projects. The search box sits directly above the
sessions list, in the extension's own sidebar panel.

## Decisions

- Free, open source, MIT license.
- VS Code does not let an extension change another extension's interface, so
  this has its own panel and does not modify Claude Code's list.
- One `WebviewView` holds both the search box and the list. A `TreeView` cannot
  keep a permanent search box.
- Plain JavaScript, no runtime dependencies, no build step.

## Version 1 — all done

- Empty search shows all sessions, newest first. Typing filters the list.
- Several words match sessions containing all of them; `"quotes"` match a phrase.
- Filters: project and date.
- Each result: title, highlighted matching text, project, date.
- Click a result: the conversation opens in an editor tab, scrolled to the match.
- Copy button on each code block.
- Resume button: opens a terminal in the session's project folder and runs
  `claude --resume <session-id>`.
- Refresh button, plus automatic refresh while the panel is visible.

Not in version 1: search by meaning, linking code lines to sessions, other AI
tools, team sharing.

## Session files — checked against real files, December 2026

The earlier notes were from memory. What is actually on disk:

- Location is as described: `~/.claude/projects/<encoded-project-path>/<session-id>.jsonl`,
  or under `CLAUDE_CONFIG_DIR`.
- **Subagent transcripts sit one level deeper**, in
  `<encoded-project>/<session-id>/subagents/*.jsonl`. Listing only top-level
  `*.jsonl` leaves them out, which is what we want.
- There is **no `summary` line type** in current files. Titles come from
  `custom-title` (`customTitle`), else `ai-title` (`aiTitle`), else the first
  user message. The old `summary` line is still read, for older transcripts.
- Around 25 line types exist; all but `user`, `assistant`, `system`,
  `ai-title`, `custom-title` and `summary` are bookkeeping and are ignored.
- `message.content` is usually a block array; `tool_result` blocks arrive on
  lines typed `user` and are not words anyone said.
- Replies really are split across lines sharing `message.id`, and are merged.
- Injected wrappers are more numerous than remembered: `<system-reminder>`,
  `<ide_opened_file>`, `<ide_selection>`, `<task-notification>`,
  `<command-message>`, `<local-command-caveat>`, `<local-command-stdout>`.
  `<command-name>` and `<pasted_content>` hold the user's own words and are
  unwrapped, not dropped.
- **Closing tags carry attributes**: `</pasted_content id="ab12">`. A plain
  `</tag>` backreference misses them.
- Files get big — 77 MB was seen — but nearly all of that is tool output the
  parser drops: that file parses in 233 ms and holds 14 MB. The size limit is a
  configurable guard (`maxSessionFileMB`, default 512), and anything skipped is
  named in the output channel rather than dropped silently.
- `isSidechain` is false throughout top-level files; `isMeta` marks injected
  user lines and is skipped.

## Rules — all met

Read only; no network or telemetry; damaged lines skipped; background indexing
that re-reads only files whose size or modified time changed; session text added
to the page as text under a strict CSP; session ids checked against a strict
pattern before reaching a terminal; parser, search and index in `src/core/` free
of any `vscode` import and tested with plain Node; the unofficial status stated
in the README, the sidebar footer and the conversation view.

## Layout

```
src/core/     parser, search, index, paths, markdown  (no vscode import)
src/          extension.js, panel.js, viewer.js, webview.js
media/        panel.js/css, viewer.js/css, icon.svg
test/         61 tests over invented sample sessions, plus VS Code and DOM stubs
```

## Still to decide

- **Answered:** the name is `claude-session-search`, the repository is
  https://github.com/AbdiTolesa/claude-session-search and `publisher` is set to
  `AbdiTolesa`. That publisher ID must exist on the Visual Studio Marketplace
  before `vsce publish` will accept it — create it at
  https://marketplace.visualstudio.com/manage, and change the field if you
  register a different name.
- A Marketplace listing wants a 128×128 PNG `icon` in `package.json`; only the
  monochrome Activity Bar `media/icon.svg` exists so far.
- **Answered:** Claude Code's extension offers no command that opens a given
  session — `claude-vscode.reopenClosedSession` takes no argument and reopens
  only the last closed one. The terminal remains the only route. Worth
  re-checking when that extension updates.

## Next steps

1. Press <kbd>F5</kbd> and try it against real sessions.
2. Decide the name and publisher, then `npx @vscode/vsce publish`.
