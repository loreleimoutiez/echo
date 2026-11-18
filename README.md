# Echo

Echo is a persistent conversational companion and work partner with an editable personality. Chat about everyday life, hobbies, ideas, feelings, humor, or work. Echo follows your topic and tone, drawing on project context when it fits the conversation. Open native Codex and interactive shells in tabs alongside the conversation.

## Install on Linux

Make Node.js 22.13 or newer, npm, tmux 3.4 or newer, AWF, and the Codex CLI available on your shell's `PATH`. If you use nvm, select your Node version before running the installer. Run `codex login` for default chat, handoff drafting, and Codex account usage. Compatible chat can run without a Codex login. The workspace was verified with AWF v0.11.10-2-g62550c8.

From the source checkout, run:

```sh
./install.sh
```

The installer runs `npm ci` in the checkout, installs the command in `$HOME/.local/bin`, and adds **Echo** to your desktop application menu. The launcher is stored in `${XDG_DATA_HOME:-$HOME/.local/share}/applications`. It opens Echo in a terminal in your home directory and uses the tool locations found during installation, including Node installed through nvm.

Run `echo-tui` from a project directory to start there. If `$HOME/.local/bin` is missing from your shell's `PATH`, run `"$HOME/.local/bin/echo-tui"` directly or add that directory to your shell configuration.

Keep the source checkout at its installed location. Both the command and the desktop launcher use files there. To update, update the same checkout and rerun `./install.sh`. Rerun it after changing where your prerequisites are installed, such as when switching Node versions with nvm.

For direct use from the source checkout, `./start.sh` and `npm start` also launch Echo after dependencies are installed.

## Work with tabs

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

## Talk with Echo

Type a message in an Echo tab and press Enter. Use `/help` for the complete command list.

- `/identity` edits Echo's personality and conversational style. `/profile` records your goals and collaboration preferences across projects.
- `/vision` records the product brief for the current directory. Use `/reference` to save project notes with optional activation keywords.
- `/remember` saves a project fact. `/personal` saves a fact across projects. Echo can also propose memories about lasting interests, preferences, ongoing topics, and work details you explicitly share. Review proposals with `/memory`, correct them with `/edit`, and activate them with `/accept`. Use `/forget` to remove an entry from future memory retrieval.
- `/history` displays recent messages. `/summary` displays or replaces the rolling conversation summary.
- `/tabs` lists workspace tabs. `/capture <index>` includes recent terminal output in your next message.

Projects are keyed by their starting directory. Open Echo from a consistent project root to keep its project history, brief, and memories together.

## Choose an ordinary chat provider

Echo defaults to `ECHO_CHAT_PROVIDER=codex`. AWF runs Codex and lets Codex select its model. To use a Chat Completions backend for ordinary chat, set these variables in the shell environment or in `.env.local` at the root of the Echo checkout, then reopen the chat tab. Shell values take precedence over the file.

```dotenv
ECHO_CHAT_PROVIDER=openai-compatible
ECHO_CHAT_BASE_URL=https://openrouter.ai/api/v1
ECHO_CHAT_MODEL=your-provider-model-id
ECHO_CHAT_API_KEY=your-provider-api-key
```

Use the API base URL up to the version path. AWF adds `/chat/completions`. Echo accepts HTTPS endpoints and explicit HTTP loopback endpoints such as `http://127.0.0.1:11434/v1`. A loopback server that allows unauthenticated requests can use an empty key. Echo supplies the key as `OPENAI_API_KEY` in the compatible AWF child process only.

The selected backend receives the same Echo prompt and context, including the persona, relevant memories and lorebook entries, recent history, and any attached terminal capture. Echo saves replies, summaries, and memory proposals and handles audio the same way with either provider. Compatible chat reports provider errors directly and uses the selected backend's quota. `/handoff` drafting and native Codex tabs use Codex. `/quota` reports Codex usage on demand.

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

## Voice

Set `ELEVENLABS_API_KEY` in the environment or in a local `.env.local` file. Optionally set `ELEVENLABS_VOICE_ID` to choose a different voice. Install `ffplay` for playback.

Use `/voice-id` to view the saved voice ID or `/voice-id <id>` to update it. If set, `ELEVENLABS_VOICE_ID` takes precedence during playback. Use `/speak` to play the latest response or `/voice` to toggle automatic playback. ElevenLabs receives the reply text when playback is requested.

The Echo tab shows a small ripple in the tmux status bar while ffplay is playing a reply. Press Ctrl-C to cancel playback.

## Codex usage

With default Codex chat, the Echo tab shows the remaining percentage for the Codex usage window closest to its limit, alongside its duration. Echo checks when the tab opens and every five minutes using the Codex app server's account rate-limit read. Use `/quota` to refresh and show all available windows, including from chat outside tmux. The indicator shows “Codex quota unavailable” if Echo cannot obtain valid window data.

## How AWF fits

The [assistant workflow](workflows/assistant.yaml) runs a structured conversation turn through the selected AWF provider. Each turn receives the persona, project brief, relevant approved memories, reference notes, summary, and recent messages. Echo displays the reply, updates the summary, and queues any proposed memories for review. Echo's AWF Codex provider runs with a read-only sandbox and a headless approval policy. Native Codex tabs use their normal CLI settings and history.

When the serialized context grows too large, Echo removes older messages first, then trims other background context as needed. The current message is sent in full, and the persona and product brief take priority over older context. Saved history and memories stay available locally.

Echo stores its transcript, preferences, summaries, and memories in the local SQLite database under `.data`. Set `ECHO_DATA_DIR` to use a different directory. Existing local memories, reference notes, custom identity, and voice settings are reused. The current chat opens a dedicated conversation for its directory. Per-turn AWF state is stored in a private temporary directory and removed at the end of each turn.
