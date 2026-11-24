# Echo user guide

Echo is a terminal user interface (TUI) for an AWF-powered work partner and conversational companion. Each project directory has its own saved context, so you can return to ongoing work and continue the conversation alongside shell and native Codex tabs.

[Back to Echo](../README.md)

- [Install and update](#install-and-update)
- [Use the workspace](#use-the-workspace)
- [Keep and review memories](#keep-and-review-memories)
- [Customize the theme](#customize-the-theme)
- [Personality and lorebooks](#personality-and-lorebooks)
- [Choose a conversation model](#choose-a-conversation-model)
- [Voice playback](#voice-playback)
- [Usage quotas](#usage-quotas)
- [Hand off a brief to Codex](#hand-off-a-brief-to-codex)
- [Share context from a Codex tab](#share-context-from-a-codex-tab)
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

Click a tab name in the top tmux bar to switch tabs. In Echo, click **Workspace**
in the upper right, press **F5**, or type `/workspace`. Click an action or press
its displayed number. Choose **Shell**, **Codex**, or **Echo** to open a new
tab. Enter or paste a folder path when prompted, or leave the field empty and
press Enter to use the current Echo folder. Press Escape to return to the menu.

The Workspace list includes open tabs. In a wide terminal, the right panel
shows the selected tab’s folder and actions. In a narrow panel, select a tab
to open its details. Click **Switch**, or press Enter from the details, to
open the tab. Use **Close tab** to close it after confirmation. **Watch**
opens the selected Codex tab in Watch.

Press Ctrl-b, release it, then press the listed key.

| Key | Action |
| --- | --- |
| t | Open a shell in the active pane's directory |
| Shift-c | Open native Codex in that directory |
| e | Open the Echo conversation for that directory |
| w | Choose a tab |
| n / p | Go to the next or previous tab |
| comma | Rename the current tab |
| & | Close the current tab |
| Shift-q | Close the workspace and all its tabs |

You can also right-click a tab in the top bar and choose **Rename**. In the **Workspace** menu, click a button, use the arrow keys and Enter, or press the number beside an action.

Shell and Codex tabs show the main Echo conversation on the right. Click
the Echo panel to type there, or click the terminal to return to it. You
can also switch pane focus with **Ctrl-b**, then **o**. The panel shares
the same draft and active call across terminal tabs. Its project stays
the one you used to start the workspace. Open a dedicated Echo tab to
talk about a different project.

From inside any shell tab, run the following commands to open tabs at specific paths. They also work from an ordinary shell outside Echo to start a workspace with that tab.

```sh
echo-tui shell ~/projects/example
echo-tui codex ~/projects/example
echo-tui assistant ~/projects/example
```

Each tab starts with your ordinary operating-system permissions. Use `sudo` interactively from a shell when needed. To resume a native Codex discussion, open a shell tab in the project and run `codex resume`. Echo's workspace closes its terminal processes when you exit. Echo's conversation and memory are available the next time you open the same directory.

### System information

The Echo tab shows its active profile and a compact summary of disk space, available RAM, and CPU temperature. Click the summary, choose **System** in **Workspace**, or type `/system` for details. The System panel shows filled bars and numeric percentages for used RAM and disk space, next to the available capacity. Disk space refers to the filesystem that contains the current Echo project. CPU and GPU temperatures appear when Linux exposes a recognized sensor. Echo reads these values locally and leaves them out of model requests.

### Reset Echo conversations

Choose **Reset conversations** in the **Workspace** menu or run
`/reset-conversations`. Read the warning, type exactly `RESET CONVERSATIONS`
in the confirmation field, and press Enter. Press Escape or click **Cancel**
to keep the conversations. Any other confirmation text cancels the reset.

The reset clears all Echo conversations across every directory in the current
Echo data store, including transcripts, summaries, titles, last-used references,
and search index entries. It preserves persona, settings, user profile, active
and pending memories with their original scope, project vision, reference cards,
lorebooks, and native Codex sessions. Open Echo tabs keep their directories and
clear cached transcripts and reply playback. Replies still in progress when
the reset runs cannot restore deleted conversations.

### Echo chat controls

Echo opens recent saved messages for the current directory and follows new replies
when you are at the bottom of the transcript. Ask for the current date or time in the conversation. Echo uses the workspace machine’s local clock and time zone.

| Key or command | Action |
| --- | --- |
| Enter | Send the composer text or run a slash command |
| `/clear` | Clear the visible chat and keep the saved conversation and context |
| ↑ / ↓, Page Up / Page Down | Scroll the transcript while keeping your draft |
| F1 or `/help` | Open the command list. Use the same scroll keys inside help |
| F5 or `/workspace` | Open the workspace launcher |
| F6 or `/settings` | Open Echo Settings |
| ← / →, Home / End | Move within the composer |
| F2 or `/mic` | Start or stop a recording, or end the listening turn during a call |
| F3 or `/call` | Start or stop a simulated call |
| F4 or `/mic-send` | Start a recording or stop and send its transcript directly |
| Escape | Stop voice input or a call, or close help |
| Ctrl-C | Cancel active voice activity or an active reply, or close an idle Echo tab |
| `/quit` | Close the Echo tab |

Paste text using your terminal's paste shortcut, often **Ctrl-Shift-V** on
Linux. In Echo's tmux workspace, **Ctrl-b**, then **]**, pastes the tmux
buffer. Pasted multiline messages stay in the composer until you press Enter.
Paths can also be pasted into the import and directory fields.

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

## Customize the theme

Open **Settings → Theme** to see five light and five dark presets in one list. Click a button or use the arrow keys and Enter. Echo marks the active preset and shows an **Applied** confirmation in the footer. You can keep trying presets from the same screen.

**Invert colors** swaps the two main colors. Its button shows **on** or **off**, and Echo saves the orientation across restarts. Select **Custom accent** to enter a hex color, or **Restore preset accent** to return to the default accent. The command equivalents are `/theme <name>`, `/theme-invert`, and `/theme-accent <color|default>`. Saved names from the previous palette list fall back to Teal.

The chat and native terminal panes share the theme's default background. Programs that draw their own backgrounds can override it. Color depth depends on the terminal, and Echo adjusts foregrounds where needed to keep text readable.

## Personality and lorebooks

Click **Settings** at the top of the Echo tab, choose it from **Workspace**,
or press **F6**. Choose
**Personality**, **Memory**, or **Lorebooks** by clicking a row or moving the
highlight with the arrow keys or Tab and pressing Enter. Use Up, Down, Page Up,
or Page Down to scroll results. Escape takes you back one screen and returns you
to your chat draft when you close the panel.

Under **Memory → Review memories**, pending proposals appear first. Select a
memory, then choose **Approve proposal**, **Edit memory**, or **Remove memory**.
Use **Read full memory** for text that is shortened in the list. Editing a proposal
keeps it pending until you approve it. The slash commands `/accept`, `/edit`, and
`/forget` also accept a unique ID prefix from `/memory`.

Open **Memory → Context used** to see the saved memories and references sent
for the project's last successful chat reply. Select a memory to review or edit
its current text, or select a reference to read the excerpt that was sent.
Echo records which items reached the model. The list shows the supplied context
and cannot tell which parts the model relied on. A removed memory appears
without its text. The first reply after updating records the memory list.

Use **Review lorebooks** to see text and IDs for lorebook actions. To import a
persona or lorebook, choose **Preview import**, enter the path, and review the
result. Press Escape to return to its menu, then choose **Activate preview**.

Choose **Export JSON** under **Personality** or **Lorebooks** and enter a new
`.json` path. A lorebook export also asks for the book ID before the path.
The command equivalents are `/persona-export <file.json>` and
`/lorebook-export <book-id> <file.json>`. Echo creates files with mode
`0600` and refuses existing paths. Exports use the import formats and contain
the selected persona or book data only. Persona exports use the name
`Echo` for unnamed profiles and include the saved voice ID. A lorebook must
have at least one entry and fit the import size limit to be exported.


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

Use **Settings → Personality** to view or set the saved voice ID.

Use `/voice-id` to view the saved voice ID or `/voice-id <id>` to update it. If set, `ELEVENLABS_VOICE_ID` takes precedence during playback. Use `/speak` to play the latest response or `/voice` to toggle automatic playback. ElevenLabs receives the reply text when playback is requested.

Fading circular ripples appear above the composer while Echo is speaking, including in the side panel when it has enough space. Press Ctrl-C to cancel playback.

When a workspace opens, Echo plays a short English greeting. Until you set an
ElevenLabs voice ID, it uses the bundled synthesized recording. Once you set
a voice ID, Echo uses only a matching ElevenLabs recording. If it is missing
and a key is available, Echo generates it before playing it. Cached
recordings work offline. Changing the voice prepares the matching recording.
Playback requires `ffplay`.

Use **Settings → Personality → Startup greeting** to toggle playback, or
**Generate ElevenLabs greeting** to regenerate the recording. The commands
are `/welcome-voice` and `/welcome-generate`. Generating a clip sends the
greeting text to ElevenLabs. The recording is stored alongside Echo’s database.

### Microphone input and simulated calls

These controls are available in fullscreen Echo chat. F1 or `/help` lists
them.

- **F2** or `/mic` starts recording. Repeat the control to stop and
  transcribe. Echo appends the transcript to the current draft. Edit the
  combined text and press **Enter** to submit it.
- **F4** or `/mic-send` starts a recording or stops it and sends the transcript
  right away. You can start with **F2** and finish with **F4**. Direct
  dictation keeps any typed draft in place and follows your `/voice` setting.
- **F3** or `/call` starts a simulated call with Echo. Speak after the
  status shows **Listening**. Echo ends the turn after about 1.5 seconds
  of silence following speech, or when you press **F2**. Echo transcribes
  and submits the turn, generates and plays the reply, then starts
  listening again. The microphone stays off while Echo prepares and
  plays the reply. Typed drafts stay in the composer during a call.
- Press **F3**, enter `/call`, or press **Escape** or **Ctrl-C** to stop a
  call. **Escape** and **Ctrl-C** also cancel a manual recording or
  transcription. Every session starts with call mode off. Calls play
  replies independently of the saved `/voice` setting.

Microphone input requires `ffmpeg` with a PulseAudio-compatible input
(PulseAudio or PipeWire's PulseAudio service), access to the audio
session, microphone permission, and `ELEVENLABS_API_KEY`. Echo uses the
default input unless `ECHO_AUDIO_INPUT` names another PulseAudio source.
Calls also require `ffplay`. If capture fails, check that the source is
available and that the terminal session can access it.

Each recording is limited to about two minutes. A capture or playback
error ends the call. ElevenLabs receives the
recorded audio for transcription and detects its language automatically.
Call transcripts go through the same configured chat provider as typed
messages. Call replies are sent to ElevenLabs for speech synthesis.
In either mode, ask Echo what it thinks or invite it to ask follow-up questions.
Echo responds using its active personality and the context of the conversation.

## Usage quotas

With default Codex chat, the Echo tab shows the remaining percentage for the Codex usage window closest to its limit, alongside its duration. Echo checks when the tab opens and every five minutes using the Codex app server's account rate-limit read. Use `/quota` to refresh and show all available windows, including from chat outside tmux. The indicator shows “Codex quota unavailable” if Echo cannot obtain valid window data.

With a configured ElevenLabs voice ID, the status bar also shows the
percentage remaining in the subscription allowance reported for your API key.
Echo refreshes it every five minutes and on `/quota`. If the key cannot read
subscription details, the indicator shows that the quota is unavailable.

## Hand off a brief to Codex

Use `/handoff [focus]` to ask Echo to draft a Codex brief from the current conversation, product vision, and relevant project context. Echo previews the brief and its target directory, which defaults to the current chat project. Drafts live in the open chat and stay out of its transcript, summary, and memory proposals.

| Command | Action |
| --- | --- |
| `/handoff-preview` | Show the exact multiline brief and its target |
| `/handoff-edit` | Edit the brief in a private temporary file, then preview the saved text |
| `/handoff-target <path>` | Select an existing directory and preview its resolved path. Relative paths start at the chat project. |
| `/handoff-send` | Send the brief as the opening prompt in a new interactive Codex tab or tile with your normal CLI permissions |
| `/handoff-cancel` | Discard the draft |

Editing uses the executable named by `VISUAL`, then `EDITOR`, or defaults to `vi`. Briefs must be valid UTF-8 and fit within 16,000 bytes. Only `/handoff-send` opens Codex. A successful launch clears the draft. If launch fails, you can preview, edit, or retry it.

## Share context from a Codex tab

Use `/tabs` to find the Codex tab's index, then `/capture <index>` to attach its recent terminal output to your next message. For a smaller excerpt, copy the passage you want to discuss into your Echo message. You can ask for a second opinion, a question to raise, or an explanation of what Codex just did.

Open **Workspace → Watch**, or type `/watch` in fullscreen Echo, and select
a Codex tab. Choose **Ask Codex for a summary** to focus its pane and put
the request in the tmux buffer. Paste into the empty Codex composer with
**Ctrl-b**, then **]**, and send or queue it. Echo shows the summary
automatically. If you leave Watch or the request takes more than three
minutes, reopen the same Watch tab and choose **Check for summary**.

Echo previews the reply identified by the markers in that request. Choose
**Edit** to revise the preview, **Back** to leave it unshared, or **Attach**
to include it with your next chat message or spoken turn. Use
**Remove attached excerpt** in Watch to cancel a pending attachment.

Use **Share recent excerpt** when exact terminal output matters. That option
previews up to 24 lines and 2,500 characters. Watch reads the selected pane
during a summary request or when you ask for an excerpt.

## Storage and data sent to services

Echo stores its conversations, summaries, personality, preferences, memories, and lorebooks in a local SQLite database under `.data` in the source checkout. Set `ECHO_DATA_DIR` to use a different directory. AWF stores each run in a private temporary directory that Echo removes when the turn ends.

The model provider receives the current message, the local clock and time zone, and the context Echo selects for that turn. That can include your personality, profile, project brief, relevant memories and lorebook entries, the rolling summary, recent messages, and terminal output you explicitly attach with `/capture <index>`. `/tabs` lists the available indices. Long conversations are shortened in the provider request so the current message fits, while the stored transcript stays intact. ElevenLabs receives the reply text when Echo plays a response and the recorded audio when Echo transcribes dictation or a call turn. Submitted transcripts go to the configured chat provider as messages.

With the default provider, AWF launches a read-only Codex session in the background. The compatible chat provider works from the context Echo supplies. Native Codex tabs use their ordinary CLI permissions and history.
