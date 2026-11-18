# Echo user guide

Echo is a terminal user interface (TUI). Its full-screen conversation runs alongside interactive shell and native Codex tabs.

[Back to Echo](../README.md)

- [Install and update](#install-and-update)
- [Use the workspace](#use-the-workspace)
- [Keep and review memories](#keep-and-review-memories)
- [Personality and lorebooks](#personality-and-lorebooks)
- [Choose a conversation model](#choose-a-conversation-model)
- [Voice playback](#voice-playback)
- [Codex quota](#codex-quota)
- [Hand off a brief to Codex](#hand-off-a-brief-to-codex)
- [Storage and data sent to services](#storage-and-data-sent-to-services)

## Install and update

Make Node.js 22.13 or newer, npm, tmux 3.4 or newer, AWF, and the Codex CLI available on your shell's `PATH`. If you use nvm, select your Node version before running the installer. Run `codex login` for default chat, handoff drafting, and Codex account usage. Compatible chat can run without a Codex login. The workspace was verified with AWF v0.11.10-2-g62550c8.

From the source checkout, run:

```sh
./install.sh
```

The installer runs `npm ci` in the checkout, installs the command in `$HOME/.local/bin`, and adds **Echo** to your desktop application menu. The launcher is stored in `${XDG_DATA_HOME:-$HOME/.local/share}/applications`. It opens Echo in a terminal in your home directory and uses the tool locations found during installation, including Node installed through nvm.

Run `echo-tui` from a project directory to start there. If `$HOME/.local/bin` is missing from your shell's `PATH`, run `"$HOME/.local/bin/echo-tui"` directly or add that directory to your shell configuration.

Keep the source checkout at its installed location. Both the command and the desktop launcher use files there. To update, update the same checkout and rerun `./install.sh`. Rerun it after changing where your prerequisites are installed, such as when switching Node versions with nvm.

For direct use from the source checkout, `./start.sh` and `npm start` also launch Echo after dependencies are installed.

## Use the workspace

Press Ctrl-b, release it, then press the listed key.

| Key | Action |
| --- | --- |
| t | Open a shell in the active pane's directory |
| Shift-c | Open native Codex in that directory |
| e | Open the Echo conversation for that directory |
| w | Choose a tab |
| n / p | Go to the next or previous tab |
| & | Close the current tab |
| Shift-q | Close the workspace and all its tabs |

From inside any shell tab, run the following commands to open tabs at specific paths. They also work from an ordinary shell outside Echo to start a workspace with that tab.

```sh
echo-tui shell ~/projects/example
echo-tui codex ~/projects/example
echo-tui assistant ~/projects/example
```

Each tab starts with your ordinary operating-system permissions. Use `sudo` interactively from a shell when needed. To resume a native Codex discussion, open a shell tab in the project and run `codex resume`. Echo's workspace closes its terminal processes when you exit. Echo's conversation and memory are available the next time you open the same directory.

### Echo chat controls

Echo opens recent saved messages for the current directory and follows new replies
when you are at the bottom of the transcript.

| Key or command | Action |
| --- | --- |
| Enter | Send the composer text or run a slash command |
| ↑ / ↓, Page Up / Page Down | Scroll the transcript while keeping your draft |
| F1 or `/help` | Open the command list. Use the same scroll keys inside help |
| Escape | Close help and return to your draft |
| ← / →, Home / End | Move within the composer |
| Ctrl-C | Cancel an active reply or voice playback, or close an idle Echo tab |
| `/quit` | Close the Echo tab |

You can compose the next message while Echo is working and send it when Echo is ready.
`/handoff-edit` gives your editor the terminal and returns to the chat when the editor exits.
Piped input and output use the plain chat interface for automation.

## Keep and review memories

Echo uses three kinds of conversation context.

| Context | Where it applies | How to manage it |
| --- | --- | --- |
| Recent messages and a rolling summary | The conversation for the current directory | `/history` and `/summary` |
| Personal memories | Every Echo project | `/personal <text>` |
| Project memories and the product brief | The current directory | `/remember <text>` and `/vision <text>` |

Echo can suggest a memory after a conversation. Use `/memory` to see pending and approved entries, `/edit <id> <text>` to correct one, `/accept <id>` to approve a proposal, or `/forget <id>` to remove an entry. Only approved memories are selected for future turns. Removing a memory entry leaves the original conversation in your history.

Projects are keyed by the starting directory. Open Echo from the same project root to keep its conversation, vision, and memories together. Echo currently ranks memories using matching words, project scope, and recency. Older transcripts remain available locally, and Echo sends a limited selection of context on each turn.

## Personality and lorebooks

Use `/identity` to view the active profile name and instructions or `/identity <text>` to set an unnamed persona. Run `/persona-import <file>` to preview a Markdown (`.md` or `.markdown`) or versioned JSON profile. Run `/persona-activate` to apply that preview across projects. Echo keeps its identity and follows your active persona in conversation and at work.

```json
{
  "version": 1,
  "name": "Design partner",
  "instructions": "Explain tradeoffs.\nAsk one concrete question when a decision is unclear.",
  "voiceId": "wRg6MnqerUps840Fs1R2"
}
```

Version 1 requires a single-line name of up to 120 characters and instructions of up to 4,000 characters. Each file must be valid UTF-8 and at most 16,000 bytes. The optional `voiceId` accepts up to 128 letters, digits, underscores, or hyphens. Activation saves the name, instructions, and supplied voice together. If you omit `voiceId`, import Markdown, or edit the style directly, Echo keeps the saved voice.

A lorebook is a set of reusable reference notes. Use it for things you want to define explicitly, such as house rules for a game, shared terminology, or project constraints. For a single project note, use `/reference <title> | <keywords> | <text>`.

Run `/lorebook-import <file.json>` to preview a UTF-8 JSON lorebook and `/lorebook-activate` to save and enable its entries. Paths are relative to the chat's project directory and may contain spaces. Absolute paths also work. Previews last for the current chat process, and activation uses the version you previewed.

```json
{
  "title": "Product notes",
  "scope": "project",
  "entries": [
    {"title": "Release checklist", "text": "Run the offline suite before a release.", "keywords": ["release", "deploy"]},
    {"title": "Core audience", "text": "The first release serves small teams.", "keywords": []}
  ]
}
```

Use `"project"` to limit a book to the current directory or `"personal"` to make it available in every project. An empty `keywords` array makes an entry eligible on every turn. Otherwise, any keyword appearing in the current message makes it eligible. Matches ignore case and accents and can occur within a word. A file may contain up to 128,000 bytes and 1–50 entries. Titles are limited to 120 characters, entry text to 1,500 characters, and each entry can have up to 20 keywords of up to 80 characters each. Keywords cannot contain commas.

- `/lorebooks` shows visible books and entries with their IDs.
- `/lorebook-edit <book-id> <personal|project> <title>` updates a book's title and scope.
- `/lore-entry-edit <entry-id> <entry JSON>` replaces an entry using a single-line JSON object with the same three fields as the example.
- `/lorebook-remove <book-id>` removes a book and its entries. `/lore-entry-remove <entry-id>` removes one entry.
- `/references-used` shows the reference excerpts actually sent on this chat's last successful AWF turn. Echo sends at most four eligible references and may drop some to fit the context byte budget. The record persists between launches.

## Choose a conversation model

Echo defaults to `ECHO_CHAT_PROVIDER=codex`. AWF runs Codex and lets Codex select its model. To use a Chat Completions backend for ordinary chat, set these variables in the shell environment or in `.env.local` at the root of the Echo checkout, then reopen the chat tab. Shell values take precedence over the file.

```dotenv
ECHO_CHAT_PROVIDER=openai-compatible
ECHO_CHAT_BASE_URL=https://openrouter.ai/api/v1
ECHO_CHAT_MODEL=your-provider-model-id
ECHO_CHAT_API_KEY=your-provider-api-key
```

Use the API base URL up to the version path. AWF adds `/chat/completions`. Echo accepts HTTPS endpoints and explicit HTTP loopback endpoints such as `http://127.0.0.1:11434/v1`. A loopback server that allows unauthenticated requests can use an empty key. Echo supplies the key as `OPENAI_API_KEY` in the compatible AWF child process only.

The selected backend receives the same Echo prompt and context, including the persona, relevant memories and lorebook entries, recent history, and any attached terminal capture. Echo saves replies, summaries, and memory proposals and handles audio the same way with either provider. Compatible chat reports provider errors directly and uses the selected backend's quota. `/handoff` drafting and native Codex tabs use Codex. `/quota` reports Codex usage on demand.

To return to the default, set `ECHO_CHAT_PROVIDER=codex` and reopen the Echo tab.

## Voice playback

Set `ELEVENLABS_API_KEY` in the environment or in a local `.env.local` file. Optionally set `ELEVENLABS_VOICE_ID` to choose a different voice. Install `ffplay` for playback.

Use `/voice-id` to view the saved voice ID or `/voice-id <id>` to update it. If set, `ELEVENLABS_VOICE_ID` takes precedence during playback. Use `/speak` to play the latest response or `/voice` to toggle automatic playback. ElevenLabs receives the reply text when playback is requested.

The Echo tab shows a small ripple in the tmux status bar while ffplay is playing a reply. Press Ctrl-C to cancel playback.

## Codex quota

With default Codex chat, the Echo tab shows the remaining percentage for the Codex usage window closest to its limit, alongside its duration. Echo checks when the tab opens and every five minutes using the Codex app server's account rate-limit read. Use `/quota` to refresh and show all available windows, including from chat outside tmux. The indicator shows “Codex quota unavailable” if Echo cannot obtain valid window data.

## Hand off a brief to Codex

Use `/handoff [focus]` to ask Echo to draft a Codex brief from the current conversation, product vision, and relevant project context. Echo previews the brief and its target directory, which defaults to the current chat project. Drafts live in the open chat and stay out of its transcript, summary, and memory proposals.

| Command | Action |
| --- | --- |
| `/handoff-preview` | Show the exact multiline brief and its target |
| `/handoff-edit` | Edit the brief in a private temporary file, then preview the saved text |
| `/handoff-target <path>` | Select an existing directory and preview its resolved path. Relative paths start at the chat project. |
| `/handoff-send` | Send the brief as the opening prompt in a new interactive Codex tab with your normal CLI permissions |
| `/handoff-cancel` | Discard the draft |

Editing uses the executable named by `VISUAL`, then `EDITOR`, or defaults to `vi`. Briefs must be valid UTF-8 and fit within 16,000 bytes. Only `/handoff-send` opens Codex. A successful launch clears the draft. If launch fails, you can preview, edit, or retry it.

## Storage and data sent to services

Echo stores its conversations, summaries, personality, preferences, memories, and lorebooks in a local SQLite database under `.data` in the source checkout. Set `ECHO_DATA_DIR` to use a different directory. AWF stores each run in a private temporary directory that Echo removes when the turn ends.

The model provider receives the current message and the context Echo selects for that turn. That can include your personality, profile, project brief, relevant memories and lorebook entries, the rolling summary, recent messages, and terminal output you explicitly attach with `/capture <index>`. `/tabs` lists the available indices. Long conversations are shortened in the provider request so the current message fits, while the stored transcript stays intact. ElevenLabs receives the reply text when you request playback.

With the default provider, AWF launches a read-only Codex session in the background. The compatible chat provider works from the context Echo supplies. Native Codex tabs use their ordinary CLI permissions and history.
