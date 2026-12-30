# Claude Code Session Search

Search the full text of your local Claude Code sessions, across every project,
from a panel in VS Code.

**This is an unofficial extension. It is not made by, endorsed by, or affiliated
with Anthropic.** "Claude" and "Claude Code" belong to Anthropic.

## What it looks like

The panel lists every session, newest first, with the search box above it:

![The Sessions panel in the VS Code sidebar: a search box above a list of sessions, each showing its title, project, branch, date and message count](images/sessions.png)

Typing highlights every match, and widening the date filter to **Any time**
searches as far back as your sessions go:

![Search results for the word "pagination": three matching sessions, each showing the lines that matched with the word highlighted](images/search.png)

## What it does

- A search box sits directly above the list of sessions. Empty search shows
  every session, newest first; typing filters the list as you type.
- Several words match sessions that contain **all** of them.
- Filter by project and by date.
- Every result shows its title, the matching text with the words highlighted,
  the project and the date.
- Click a result to open the whole conversation in an editor tab, scrolled to
  the message that matched.
- Every code block has a Copy button.
- **Resume** opens a terminal in the session's own project folder and runs
  `claude --resume <session-id>`.
- Refresh by hand, or let the panel re-read changed files while it is visible.

## How a search matches

Terms match **whole words**, so `divi` finds "Divi" and leaves "divider" and
"divide" alone. A common English ending may follow, because that is nearly
always what people mean:

| Query | Matches | Does not match |
| --- | --- | --- |
| `divi` | Divi, DIVI | divider, divide, subdivided |
| `redirect` | redirect, redirects, redirected, redirecting | redirector |
| `5` | 5 | 50, 5th |
| `divi 5` | a session with both words | a session about dividers |
| `"canonical url"` | that exact phrase | canonical urlencoded |

When you want the looser match, ask for it with `*`:

| Query | Matches |
| --- | --- |
| `divi*` | anything starting with "divi": Divi, divider, divide |
| `*divi` | anything ending with "divi" |
| `*divi*` | "divi" anywhere inside a word: subdivided |

Punctuation separates words, so `redirect` finds "redirect-free", and a term
made of punctuation — `$5.00`, `(a bargain)` — matches literally. Nothing in a
query is ever read as a regular expression.

## Installing

From a packaged file:

```sh
npx @vscode/vsce package
code --install-extension claude-session-search-0.1.1.vsix
```

Or open this folder in VS Code and press <kbd>F5</kbd> to run it in the
Extension Development Host.

## Using it

Open the magnifier icon in the Activity Bar, or run **Claude Code Session Search:
Search Sessions** from the Command Palette (<kbd>Cmd/Ctrl</kbd> +
<kbd>Alt</kbd> + <kbd>F</kbd>).

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `claudeSessionSearch.configDir` | `""` | Where to read sessions from. Empty means `CLAUDE_CONFIG_DIR`, or `~/.claude`. |
| `claudeSessionSearch.autoRefresh` | `true` | Re-read changed session files while the panel is visible. |
| `claudeSessionSearch.refreshIntervalSeconds` | `15` | How often to look for changes. |
| `claudeSessionSearch.resumeCommand` | `claude --resume` | The command Resume runs; the session id is appended. |
| `claudeSessionSearch.showThinking` | `true` | Show Claude's thinking in the conversation view, collapsed. |

## Privacy and safety

- **Read only.** The extension never writes to, moves or deletes a session file.
- **No network.** It makes no requests and sends no telemetry. Session text
  never leaves your machine.
- Session text is added to the page as text, never as HTML, under a content
  security policy that allows no remote content and no inline scripts.
- A session id is checked against a strict pattern before it is ever put in a
  terminal command.
- Lines that cannot be read are skipped; one damaged file does not stop the rest.

## What it reads

Claude Code writes one JSON object per line to
`~/.claude/projects/<encoded-project-path>/<session-id>.jsonl`. The parser reads
only what it needs for the conversation:

- The title comes from a `custom-title` line, else an `ai-title` line, else an
  older `summary` line, else the first thing you said.
- Replies written across several lines that share a `message.id` are joined back
  into one message.
- Tool results, subagent transcripts (`<session-id>/subagents/`), meta lines and
  the text Claude Code injects into your messages — `<system-reminder>`,
  `<ide_opened_file>` and the rest — are left out.
- Claude's thinking is shown in the conversation view but is not searched, so
  results reflect what was actually said.

## Developing

No dependencies and no build step: it is plain JavaScript.

```sh
node --test test/       # 48 tests, pure Node, no VS Code needed
```

The parser, search and index in `src/core/` never import `vscode`, so they run
and are tested as plain Node. `src/extension.js`, `src/panel.js` and
`src/viewer.js` hold everything that talks to the editor. Tests use invented
sample sessions — no real conversation content is in this repository.

## Not in this version

Search by meaning, linking code lines back to sessions, other AI tools, and team
sharing.

## Licence

MIT. See [LICENSE](LICENSE).
