# Echo user guide

Echo is a terminal user interface (TUI) for an AWF-powered work partner and conversational companion. Each project directory has its own saved context, so you can return to ongoing work and continue the conversation alongside shell and native Codex tabs.

[Back to Echo](../README.md)

- [Install and update](#install-and-update)
- [Use the workspace](#use-the-workspace)
- [Open Daily](#daily)
- [Discord activity](#discord-activity)
- [Keep and review memories](#keep-and-review-memories)
- [Customize the theme](#customize-the-theme)
- [Personality and lorebooks](#personality-and-lorebooks)
- [Attach a PDF](#attach-a-pdf)
- [Choose a conversation model](#choose-a-conversation-model)
- [Voice playback](#voice-playback)
- [Draft a scoped report](#draft-a-scoped-report)
- [Use Codex by voice](#use-codex-by-voice)
- [Talk with Echo remotely](#talk-with-echo-remotely)
- [Usage quotas](#usage-quotas)
- [Hand off a brief to Codex](#hand-off-a-brief-to-codex)
- [Share context from a Codex tab](#share-context-from-a-codex-tab)
- [Storage and data sent to services](#storage-and-data-sent-to-services)

## Install and update

### Linux quick start

Clone Echo with Git, then run the guided installer.

```sh
git clone https://github.com/loreleimoutiez/echo.git
cd echo
./install.sh --guided
```

The installer checks Node.js 22.13 or newer, npm, tmux 3.4 or newer, AWF,
and the Codex CLI. It asks before installing missing tools. System
packages may require administrator permission. When prompted, sign in
to Codex to use the default chat model and open Echo.

Send a first message such as “Hi Echo, what can we do together?” in
**General**. Use **Workspace → New Echo tab** to start a conversation in
a project folder, or **Workspace → Shell** to open a terminal there. In
that shell you can run `codex` or `codex resume`. Read `/setup` in Echo
to return to the first-conversation guidance.

### Installation options and updates

- **From an archive.** Extract the archive to a permanent folder and run
  `./install.sh --guided` in the extracted `echo` directory. To build an
  archive from a Git checkout, use `bash package-echo.sh /path/to/echo.tar.gz`.
- **With tools already installed.** Run `./install.sh --check` to check the
  available tools or `./install.sh` to install Echo without the guided steps.
  If you use nvm, select the Node version before running the installer.
- **Open Echo.** Use the application menu or `~/.local/bin/echo-tui`.
  Use `./install.sh --desktop` to add a desktop shortcut or `--no-desktop`
  to skip the prompt. The launcher points to your extracted folder or
  checkout, so keep that folder in place.
- **Update Echo.** Update the same checkout and rerun `./install.sh`.
  Reload the TUI and restart the Echo Remote tab to use the new code.
- **Add optional services.** Run `echo-tui configure voice` or
  `echo-tui configure openrouter` in an Echo Shell to enter keys with
  masked input. Use `echo-tui configure codex` to restore the default
  chat provider. Reload Echo after configuring a provider.

### Try Echo on Windows with WSL 2

Windows support is experimental. Use a Windows computer that supports WSL 2.
[Download the Echo ZIP](https://github.com/loreleimoutiez/echo/archive/refs/heads/main.zip)
and extract it to a permanent folder. Open PowerShell in that folder and run:

```powershell
Unblock-File -LiteralPath .\windows-install.ps1, .\windows-shortcut.ps1
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\windows-install.ps1
```

1. **If WSL and Ubuntu are missing**, accept the Ubuntu installation and
   the Windows administrator prompt. Restart if Windows asks. Open **Ubuntu**
   from Start, finish creating your Linux user, then rerun the PowerShell
   commands.
2. **When Ubuntu is ready**, the script runs the guided Echo installer inside
   WSL. It checks and offers to install the Linux tools, then offers Codex
   sign-in. Use Ubuntu 24.04 or newer for tmux 3.4 or newer.
3. **Open Echo (WSL)** from the Windows Start menu and send a first
   message in General. If you use another WSL distribution, supply
   `-Distribution` with its exact name.

The commands unblock only the two Echo scripts and set the execution policy
for the new PowerShell process. The Windows bootstrap has not been validated
end to end on a Windows machine. [Microsoft WSL installation guide](https://learn.microsoft.com/windows/wsl/install)

Verify Shell and Codex tabs, Windows clipboard paste and copy, microphone
input, and private Remote access on the actual Windows machine before relying
on them. Echo can use the Windows clipboard when WSL interop is available.
Voice and Remote on Windows require separate device and network testing.

## Use the workspace

Echo fills the window when there are no work tabs. As soon as you open a
Shell or Codex tab, the conversations move to the right-hand panel. Closing
the last work tab returns Echo to the full window.

**Workspace → New Echo tab** opens a folder conversation in the side panel.
**General** stays open for everyday conversation and keeps Settings and
Workspace available. Click a conversation title on the right of the top bar
to switch. **F9** and **F10** cycle through every chat from the Echo
panel, including projects hidden when the bar is crowded. Opening the same
project again selects its existing conversation. The selected chat follows you
across Shell and Codex tabs. Right-click a project conversation and choose
**Close project chat** to close that conversation.

### Daily

Click the cup beside **Echo**, or press **Ctrl-b**, then **Shift-r**. Select
one or more Codex tabs and choose **Run Daily**. Echo asks only those tabs
what happened, what remains blocked, and where to resume. Each update is
saved in the Echo conversation where you started Daily, so you and Echo
can refer back to the same information. Use `/last-recap` to see it again.

Open **Workspace → Watch** to share an excerpt or a Codex summary on demand.

### Display and work tabs

In **Settings → Display**, choose what appears below the chat. Keyboard shortcuts
and voice playback controls are on by default. System summary, usage quotas, and
the idle **Ready** label are off by default. Hiding hints or buttons keeps their
keyboard shortcuts available. **Workspace → System** still shows the detailed
readings and quotas.


Click a tab name in the top tmux bar to switch tabs. New work tabs open after the last tab. To insert a tab at a specific spot, right-click a title and choose **New tab after**. Right-click a title and
choose **Tab outline** to add or clear a color. The three-row tab bar keeps the same height when you add or clear an outline. Echo remembers the outline
with the restored tab. An amber background and **!** mark a
Codex tab with a recognized approval or question prompt. The badge clears once
the prompt closes. A blue **•** marks a new final reply in another Codex tab and can appear alongside the
exclamation mark. Switching to that tab clears the dot. Echo plays a short chime for new replies
in the background when voice playback is enabled. Toggle it under **Settings →
Voice → Toggle Codex completion chime**, or run `/codex-chime`.

In a voice call, ask which Codex sessions need you, ask Echo to open the
waiting session by name, or ask it to read the prompt. Respond to approval
requests in the Codex tab. You can also ask to hear or summarize a final reply.

### Open tabs and use favorites

In Echo, click **Workspace**
in the upper right, press **F5**, or type `/workspace`. Click an action or press
its displayed number. Choose **Shell** or **New Echo tab**. Enter or paste a folder path when prompted, or leave the field empty and
press Enter to use the current Echo folder. Press Escape to return to the menu.
Click **☆ Save/remove folder** or press **Ctrl-S** to add or remove the folder in the field.
Click a saved favorite, or select it with the arrow keys, then press Enter
to open it. You can also use **Workspace → Favorites → Add folder favorite**
to enter a path without opening a tab. Favorites are shared across Echo projects
and saved locally.

The Workspace list includes open tabs. In a wide terminal, the right panel
shows the selected tab’s folder and actions. In a narrow panel, select a tab
to open its details. Click **Switch**, or press Enter from the details, to
open the tab. Use **Close tab** to close it after confirmation. **Watch**
opens the selected Codex tab in Watch.

Use **Workspace → Favorites → Saved folders** to open a Shell or Echo tab in
a saved path. **Saved sessions** is for tabs you want to reopen manually after
closing them. To save one, right-click its title and choose **☆ Save session**.
Echo fills in a Codex session UUID when it can identify the conversation.
Sessions without an ID open the Codex resume picker.

Choose **Saved workspaces → Save current workspace** to name a group of tabs.
Open the whole group or choose one tab from it. Echo switches to matching open
tabs when possible. The last workspace still restores automatically on launch.

### Reload, leave, and restore

Use `/reload` from any Echo conversation or `echo-tui reload` from a Shell tab.
Both commands restart General and every open project chat in their existing tabs.
Shell and Codex sessions keep running. Echo reloads saved conversations and
settings. Unsent drafts and other unsaved interface state are lost. Finish
ongoing replies and audio activity before reloading.

Close the terminal window or press **Ctrl-b**, then **d**, to leave Echo running
in tmux. Open Echo again to return to the same tabs and running processes. Tabs you closed
stay closed. After a machine restart, opening Echo restores the last saved workspace,
including tab titles and folders. Shell tabs start fresh processes. Echo opens
a Codex conversation by its exact session ID when available. On Linux it can
identify active conversations from the native Codex process. If a session has
yet to be saved by Codex or Echo cannot identify it, the tab opens the Codex
resume picker under a generic Codex title. Echo applies a saved custom title
only when it can resume the matching session ID. Echo periodically saves tab
metadata to its data directory and keeps the last identified session ID when
the same Codex process temporarily stops exposing its session descriptor.

Press Ctrl-b, release it, then press the listed key.

| Key | Action |
| --- | --- |
| t | Open a shell in the active pane's directory |
| Shift-c | Open native Codex in that directory |
| e | Open or select the project chat in the Echo panel for that directory |
| w | Choose a tab |
| n / p | Go to the next or previous tab |
| comma | Rename the current tab |
| & | Close the current work tab after confirmation |
| < | Open the current work tab's action menu |
| > | Switch or close Echo project conversations from a keyboard menu |
| Ctrl-Left / Ctrl-Right | Widen or narrow the Echo panel by five columns and save its width |
| Shift-m | Open the Daily tab picker |
| Shift-r | Open Echo tools |
| Shift-q / d | Leave Echo and keep tabs running |
| Shift-x | Stop Echo and all its tabs after confirmation |

Right-click a tab in the top bar to rename it or swap it with its immediate neighbor. Swapping keeps the active tab selected. In the **Workspace** menu, click a button, use the arrow keys and Enter, or press the number beside an action.

Shell and Codex tabs show the selected Echo conversation on the right. Drag the divider to resize the panel. Echo remembers the width across tabs and restarts. The default is 80 columns, and the panel temporarily narrows in small terminals. Click
the Echo panel to type there, or click the terminal to return to it. You
can also switch pane focus with **Ctrl-b**, then **o**. An arrow on the divider points to the pane that receives your typing. The marker beside Echo in the top bar also shows when its panel has focus. The panel shares
the same draft and active call across terminal tabs. Switch conversation tabs to change projects without leaving your current terminal.

From inside any shell tab, run the following commands to open tabs at specific paths. They also work from an ordinary shell outside Echo to start a workspace with that tab.

```sh
echo-tui shell ~/projects/example
echo-tui codex ~/projects/example
echo-tui assistant ~/projects/example
```

Each tab starts with your ordinary operating-system permissions. Use `sudo` interactively from a shell when needed. To resume a native Codex discussion, open a shell tab in the project and run `codex resume`. Leaving Echo keeps its terminal processes running. Echo's conversation and memory are available the next time you open the same directory.

### System information

If enabled in **Settings → Display**, the system summary appears below the
chat and refreshes every 15 seconds. Open **Workspace → System** or run
`/system` for the detailed view. Disk space refers to the filesystem that
contains the current Echo project. The panel includes usage bars for RAM and
disk, available CPU and GPU temperatures, and the latest provider quotas.

The warmer temperature bands begin at 65, 80, and 90°C for CPU, and 60, 75,
and 85°C for GPU. Readings are available when Linux exposes a recognized
sensor. You can also ask Echo about disk, memory, or temperature in chat.
Echo includes the relevant measurements in the provider request for that turn.

### Reset Echo conversations

Choose **Settings → Reset conversations** or run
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

### Discord activity

To show Echo activity on your Discord profile, create an application named
Echo in the [Discord Developer Portal](https://discord.com/developers/applications).
Set its application ID as `ECHO_DISCORD_APPLICATION_ID` in `.env.local`,
then run `/reload`. Choose **Settings → Discord activity → Working with Echo**
or its **Lo-fi** variant. Discord activity sharing must be enabled.

For Discord in a browser, enable **WebRichPresence (arRPC)** in Vencord once.
Echo uses an existing local Discord RPC service or starts arRPC in the
background with `npx` if no service is available. The first launch may need
network access to download arRPC. If Discord Web was already open, use
**Retry** in Vencord or reload Discord once Echo has started the bridge.
Echo clears the activity when you switch it off or leave the workspace and
stops any bridge it started. The status contains generic text, with no
project names, paths, or conversation content.

**Settings → Discord activity → Share assigned issue numbers** adds up to
five numbers from open GitHub issues assigned to your signed-in `gh` account
in the AWF CLI, Tower, ZPM, Ztick, and Airlock Vault repositories.
Issues with no linked pull request are eligible. Echo skips issues with a
closed or merged pull request linked in GitHub. It checks the 50 most recently
updated assigned issues about once a minute while publishing activity. Issue details and repository names stay
private. Use **Hide assigned issue numbers** to remove them from Discord.

### Echo chat controls

If a chat request fails, click **Retry** or type `/retry` to send it again.
Press **Ctrl-R** to retry from the chat or **Alt-E** to edit the failed message. The **Edit message** button does the same. Echo
records a turn in the conversation once it receives a usable reply.

Drag across text inside the Echo conversation to copy the selection when you
release the mouse. The selection stays inside Echo's panel, even beside a Shell
or Codex tab. On Linux, Echo tries the desktop clipboard directly through wl-copy,
xclip, or xsel. Otherwise it uses the tmux buffer and terminal clipboard
integration.

Echo opens recent saved messages for the current directory and follows new replies
when you are at the bottom of the transcript. Ask for the current date or time in the conversation. Echo uses the workspace machine’s local clock and time zone.

| Key or command | Action |
| --- | --- |
| Enter | Send the composer text or run a slash command |
| `/clear` | Clear the visible chat and keep the saved conversation and context |
| Mouse wheel, ↑ / ↓, Page Up / Page Down | Scroll the transcript while keeping your draft |
| `/copy` | Copy the latest Echo reply to the tmux buffer and to the system clipboard if supported by your terminal |
| F1 or `/help` | Open the command list. Use the same scroll keys inside help |
| F5 or `/workspace` | Open the workspace launcher |
| F6 or `/settings` | Open Echo Settings |
| F7 / F8 | Play, pause, or resume voice / stop voice playback |
| F9 / F10 | Select the previous or next Echo conversation |
| F11 | Open the Daily tab picker |
| F12 | Enter or leave keyboard selection in the chat transcript |
| ← / →, Home / End | Move within the composer |
| F2 or `/mic` | Start or stop a recording, or end the listening turn during a call |
| F3 or `/call` | Start or stop a simulated call |
| F4 or `/mic-send` | Start a recording or stop and send its transcript directly |
| Escape | Stop voice input or a call, or close help |
| Ctrl-C | Cancel active voice activity or an active reply, or close an idle project chat |
| `/quit` | Close the selected Echo project chat. General stays open. |

In a Shell tab, drag over text and release the mouse. The selection stays
highlighted. Right-click and choose **Copy**, or press **C** while the menu
is open. **Paste** reads the desktop clipboard when available and uses the
tmux buffer if no clipboard command is available. **Esc** cancels the
selection. Native Codex tabs keep their own mouse controls.

To close a work tab, right-click its title and choose **Close tab**, or press
**Ctrl-b** then **&**. The centered confirmation explains that closing the
tab stops its processes. Choose **Keep tab open** or press **Esc** to cancel.

Paste text using your terminal's paste shortcut, often **Ctrl-Shift-V** on
Linux. In Echo's tmux workspace, **Ctrl-b**, then **]**, pastes the tmux
buffer. Pasted multiline messages stay in the composer until you press Enter.
Paths can also be pasted into the import and directory fields. Use Left and
Right, Home and End, Backspace, and Delete to edit at the cursor. In the
folder picker, Up and Down select favorite folders and Ctrl-S saves or removes
the current path.

Press **F12** to select text in the visible transcript. Move with the arrows,
press **Space** to start a selection, extend it with the arrows, and press
**Enter** to copy. Press **Escape** to cancel. Scroll to the passage first if
it is outside the visible transcript.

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

Echo automatically saves new durable memories by default. It checks for
duplicates in the same personal or project scope before saving or editing.
The model is also asked to avoid paraphrases of saved facts. When you confirm a project change, such as a bug fix, Echo can update the matching saved project memory in automatic mode. To approve
future suggestions yourself, choose **Settings → Memory → Memory saving →
Review before saving** or type `/memory-mode review`. Use `/memory` to
review, `/edit <id> <text>` to correct, or `/forget <id>` to remove a
memory. Pending proposals can still be approved with `/accept <id>`.
Removing a memory leaves the original conversation in your history.

Projects are keyed by the starting directory. Open Echo from the same project root to keep its conversation, vision, and memories together. Echo currently ranks memories using matching words, project scope, and recency. Older transcripts remain available locally, and Echo sends a limited selection of context on each turn.

## Customize the theme

Open **Settings → Theme** for eight dark and five light palettes inspired by
[VS Code color themes](https://code.visualstudio.com/docs/configure/themes).
Click a preset or use the arrow keys and Enter. Echo marks the active preset
and applies it immediately across the chat, composer, tabs, menus, status
indicators, voice animation, and supported fenced code blocks. The same palette
sets the Shell and Codex default foreground, background, and 16 ANSI colors.
Programs that explicitly request their own RGB or extended indexed colors can
still display them. If a running Codex pane retains RGB backgrounds that would
make its default text unreadable, Echo uses the inverse palette in that pane
while the rest of the workspace keeps the selected theme.

Use `/theme <name>` to select a preset by name, or `/theme` to see the
current one. Removed preset names fall back to **Graphite**.

## Personality and lorebooks

Click **Settings** at the top of the Echo tab or press **F6**. Choose
**Personality**, **Memory**, **Lorebooks**, **Theme**, or **Voice** by clicking a row or moving the
highlight with the arrow keys or Tab and pressing Enter. Use Up, Down, Page Up,
or Page Down to scroll results. Escape takes you back one screen and returns you
to your chat draft when you close the panel.

You can ask “What do you remember about me?”, “What do you know about this
project?” or “Why did you suggest that?” Echo can report saved memories and
show the references available to its earlier reply. Open **Memory → Context
used** to review them.

Under **Memory → Review memories**, pending proposals appear first. Highlight a
memory with the arrow keys or click its row. Use the buttons along the bottom,
or press **A** to approve, **E** to edit, or **R** to reject or remove it.
Click the selected memory again or press Enter to open its full details.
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

## Attach a PDF

Drop a PDF into Echo's input if your terminal inserts a file path, then press
Enter to queue it. You can drop up to five PDFs at once if the terminal
inserts separate file paths. The files share the 24 KB text limit. You can also use `/attach <path>`, including a relative
path, or `/attach-pages 12-20 <path>` to choose a range. Echo requires
`pdftotext` from Poppler. It extracts selectable text locally from up to
30 pages, with a 24 KB text limit. Scan-only PDFs need OCR first.

After attaching, type your question and press Enter. Echo sends the
extracted excerpt and the filename to the selected chat provider for that
turn. Use `/detach-file` to remove the queued attachment before sending.
Echo indexes the full selectable text page by page in local project storage
after a successful reply. Later turns receive only relevant excerpts from that
project. Use `/documents` to find the PDF ID, `/document-pages <id> 31-34` to
queue exact pages, or `/forget-document <id>` to delete its saved text. The
original PDF stays on your machine.

## Choose a conversation model

Echo defaults to `ECHO_CHAT_PROVIDER=codex`. AWF runs Codex and lets Codex select its model. To use a Chat Completions backend for ordinary chat, set these variables in the shell environment or in `.env.local` at the root of the Echo checkout, then run `/reload` if Echo is already running. Shell values take precedence over the file.

```dotenv
ECHO_CHAT_PROVIDER=openai-compatible
ECHO_CHAT_BASE_URL=https://openrouter.ai/api/v1
ECHO_CHAT_MODEL=your-provider-model-id
ECHO_CHAT_API_KEY=your-provider-api-key
```

Use the API base URL up to the version path. AWF adds `/chat/completions`. Echo accepts HTTPS endpoints and explicit HTTP loopback endpoints such as `http://127.0.0.1:11434/v1`. A loopback server that allows unauthenticated requests can use an empty key. Echo supplies the key as `OPENAI_API_KEY` in the compatible AWF child process only.

The selected backend receives the same Echo prompt and context, including the persona, relevant memories and lorebook entries, recent history, and any attached terminal capture. Echo saves replies, summaries, and memory proposals and handles audio the same way with either provider. Compatible chat reports provider errors directly and uses the selected backend's quota. `/handoff` drafting and native Codex tabs use Codex. `/quota` reports Codex usage on demand.

To return to the default, set `ECHO_CHAT_PROVIDER=codex` and run `/reload`.

## Voice playback

Set `ELEVENLABS_API_KEY` in the environment or in a local `.env.local` file. Optionally set `ELEVENLABS_VOICE_ID` to choose a different voice. Install `ffplay` for playback.

Use **Settings → Voice** to view or set the saved voice ID.
The chat shows **Play** for the latest reply when voice playback is available.
During playback, click **Pause** or **Stop**. **Resume** continues at the same
position. After stopping, **Play** restarts the reply from the beginning.
Use **F7** to play, pause or resume, and **F8** to stop.

**Settings → Voice → Playback volume**, or `/volume 50`, changes Echo's
volume for future playback, including the startup greeting. Use a value from
0 to 300, with quick choices at 200, 250, and 300. Above 200, Echo adds gain
on top of the 200% signal and rounds off only the loudest peaks. Echo saves
the setting locally and leaves the system volume unchanged.

Voice playback is enabled by default. Use **Settings → Voice → Toggle voice
playback** or `/voice-playback` to mute Echo and stop any current playback or
call. While muted, the greeting and spoken replies are off, and microphone
dictation still works. Echo remembers this setting and keeps your automatic
playback and greeting preferences for when you turn the voice back on.

Use `/voice-id` to view the saved voice ID or `/voice-id <id>` to update it. If set, `ELEVENLABS_VOICE_ID` takes precedence during playback. Use `/speak` to play the latest response or `/voice` to toggle automatic playback. ElevenLabs receives the reply text when playback is requested.

Fading circular ripples appear above the composer while Echo is speaking, including in the side panel when it has enough space. Press Ctrl-C to cancel playback.

When a workspace opens, Echo plays a short English greeting. Until you set an
ElevenLabs voice ID, it uses the bundled synthesized recording. Once you set
a voice ID, Echo uses only a matching ElevenLabs recording. If it is missing
and a key is available, Echo generates it before playing it. Cached
recordings work offline. Changing the voice prepares the matching recording.
Playback requires `ffplay`.

Use **Settings → Voice → Startup greeting** to toggle playback, or
**Generate ElevenLabs greeting** to regenerate the recording. The commands
are `/welcome-voice` and `/welcome-generate`. Generating a clip sends the
greeting text to ElevenLabs. The recording is stored alongside Echo’s database.

### Microphone input and simulated calls

These controls are available from the Echo chat panel. **F1** or `/help` lists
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

Enable **Usage quotas** in **Settings → Display** to show percentages below the chat. The Codex indicator shows the remaining percentage for the Codex usage window closest to its limit, alongside its duration. Echo checks when the tab opens and every five minutes using the Codex app server's account rate-limit read, including when Echo chat uses OpenRouter. Use `/quota` to refresh and show all available windows, including from chat outside tmux. **Workspace → System** and `/quota` report unavailable quota data.

With OpenRouter chat, the optional chat footer and `/quota` show the percentage left
for a chat key with a spending limit, or the key's total usage in dollars
if it has no limit. To show the account-wide credit percentage instead,
set `ECHO_OPENROUTER_MANAGEMENT_KEY` in `.env.local`. Echo uses that key
only for the OpenRouter credits endpoint.

With a configured ElevenLabs voice ID, the optional chat footer also shows the
percentage remaining in the subscription allowance reported for your API key.
Echo refreshes it every five minutes and on `/quota`. If the key cannot read
subscription details, the indicator shows that the quota is unavailable.

## Draft a scoped report

Open the Echo conversation you want to summarize, then choose
**Workspace → Project report** or **Options → Project report** in Remote.
Use `/project-report [focus]` for a summary or `/next-steps [focus]` for
a handover. The source is the recent completed messages in that one Echo
conversation.

To use one Codex session, run `/codex-report <tab number> [focus]` in the
Echo conversation where you want the report saved. In Remote, open the
Codex tab and choose **Report on this reply** to prepare the request. Its
source is the latest saved final answer from that Codex session. Remote
opens the matching Echo project chat if it is open, otherwise General.

AWF extracts evidence and drafts the report in two steps. The report
identifies its source. It only uses the scoped excerpt and stays in the
chosen Echo conversation.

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

## Use Codex by voice

In a simulated call (**F3**), say “Open Codex in the Echo project” using the
name of a saved folder, then “Ask Codex where we are.” Echo says which tab and
directory will receive the message and reads it back. Say “Confirm,” “Cancel,”
or “Correct it to …”. Echo sends only when the Codex composer appears empty.

Say “Read the latest reply from Codex” to hear the exact saved reply, or
“Summarize where we are” to hear a summary of that reply. This uses the
selected native session's saved response when available. Use Watch to provide
other context for Echo's own opinion.

## Talk with Echo remotely

Echo Remote connects a browser or installed web app to the workspace on your
computer. It starts in General. Use **Open tabs** to switch to a project
conversation, inspect a shell, or work with a native Codex session.

### Connect from the Echo workspace

Open **Workspace → Echo Remote** with the mouse or use **F5**, the arrow
keys and **Enter**. Echo starts a loopback listener and opens a terminal tab
with a private Tailscale HTTPS link. Install Tailscale and sign both devices
into the same tailnet first. If Tailscale prints a consent link, open it and
follow the prompts for HTTPS. If Serve denies access, Echo asks whether to
make your Linux account a Tailscale operator and retries after the system
administrator prompt succeeds. Operator permission applies to Tailscale on
this machine. Echo uses port 443 when available and falls back to 8443 if
the default port already has a Tailscale route. Use the exact HTTPS address
shown in the tab.

Open the link on the phone, or scan the QR code if `qrencode` is installed
on the host. Enter the ten-minute access code shown once the private link
is ready. The host confirms when the browser accepts its session cookie. Use **Remember
this device** to keep access for up to 30 days. Close the Echo Remote tab to
stop the private listener and proxy, or choose **Workspace → Revoke Remote
access** to invalidate all paired devices and the outstanding access code.
After revoking access, restart the Echo Remote tab to generate a new code.

### Test the local listener manually

1. Open Echo on Linux. In a dedicated **Shell** tab inside Echo, run
   `echo-tui remote`. Leave the tab running and keep the computer awake.
2. Open `http://127.0.0.1:4174` in a browser **on the host** and enter the
   temporary access code printed in the Shell. This local test works without
   Tailscale. If port 4174 is already in use, run `echo-tui remote 4175` and
   substitute port 4175 in the addresses and commands below.

### Connect a phone with Tailscale manually

Use these steps if you chose to start the listener from a shell. The
**Workspace → Echo Remote** setup above configures Serve for you.

1. [Install Tailscale on the Linux host](https://tailscale.com/docs/install/linux)
   and on the phone. Sign in on both devices and verify that both appear in
   the same private Tailscale network. Enable Tailscale on the phone.
2. With `echo-tui remote` still running, open a **second** terminal on the
   Linux host and run `tailscale serve 4174`. If Tailscale reports a permission
   error, run `sudo tailscale serve 4174` on the host. If it prints a link to
   enable HTTPS, complete that step. Keep the Serve command running.
3. On the phone, open the **HTTPS** URL printed by Tailscale Serve. The
   `http://127.0.0.1:4174` address only works on the Echo computer. Enter the
   Echo access code and choose **Se connecter**. On a device you control,
   **Mémoriser cet appareil** keeps that browser signed in for 30 days.
4. Echo Remote defaults to French. Choose **English** in the options menu
   if you prefer. Write a message or tap the handset button to call Echo.
   Grant microphone access when the browser asks for it. Echo starts
   listening again when its reply finishes.

Echo Remote is served by your Echo computer. Tailscale Serve provides the
private HTTPS connection and is optional if you already have another private
HTTPS route to the host. Keep access limited to your authorized devices and
users. Use [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve)
for this setup and leave public sharing disabled.

### Troubleshoot the connection

- If the phone cannot load the site, first open the loopback address on the
  Linux host to confirm the Echo listener is running. Then check that Tailscale
  is connected on both devices and use the exact HTTPS URL from Serve.
- If `tailscale serve status` says `No serve config` while the Serve terminal
  is still open, try `tailscale serve status --json`. A foreground HTTPS
  proxy can appear under `Foreground`. The proxy target may be HTTP on
  loopback even though the address you open on the phone is HTTPS.
- If the page loads but the code is rejected after a restart, use the new
  code printed by Echo Remote. A browser already signed in with **Remember
  this device** can stay connected across restarts.

### Respond to a Codex request

Open a Codex tab marked as waiting in **Open tabs** to see its active
request, project directory and supported choices. Select a choice and use
**Confirm** to send it. Echo checks that the session and displayed request
still match before sending the choice. Stay in **Requests** to see subsequent
requests from the same session as they appear. Each requires its own
confirmation. In a call, you can ask which sessions
need attention, ask Echo to read a named session’s request, and choose a
displayed option by number. Confirm or cancel before Echo sends it. Menus
that Echo cannot verify, such as forms that need free text, remain readable
when the request is recognized.

### Follow the workspace

**Open tabs** lists General, Echo project chats, Shells and Codex tabs already
open in the workspace. The page checks for updates every five seconds. Use
**Refresh** to check immediately. Activity indicators cover Codex turns and
foreground Shell commands. Open a Shell or Codex tab to see its actions.
While the terminal is idle, choose **Recent lines** to show up to six
visible lines without sending input or interrupting the terminal.

The label above the composer shows the current destination. Select **General**
or a project chat to open its Echo history and send a message there. Select
a **Codex** tab to draft a message for that session, read its latest answer,
or review a waiting request. A Codex draft goes to the terminal only after
confirmation and when the session is ready. Select a **Shell** to see its
folder and status. Choose **Talk to Echo** to open the matching project
chat if it exists, or General. Use **General** above the composer to return
at any time.

The transcript scrolls above the composer. Press **Enter** to submit or
**Shift+Enter** for a new line. An Echo history opens with its latest 30 messages.

To install Echo Remote, open its private HTTPS address and choose
**Options → Install Echo Remote**. On a browser that supports an install
prompt, use that prompt. On an iPhone, use **Share → Add to Home Screen**.
The app shortcut uses the Echo icon and the same private address. If the
host is offline, the shortcut shows a reconnect page. Conversations,
terminal output, and pairing codes are never cached by the app.

Echo Remote uses the same local knowledge as the TUI. When a question
matches a known topic, both interfaces can include memories or lorebook
entries saved in another project. New memories proposed during remote
conversations follow the same automatic or review-before-saving setting.

### Text, voice notes and calls

Write in the message field to chat silently, or use the microphone button beside the composer, record, then
choose **Terminer**. You can listen to the recording before you send it or
discard it. Echo transcribes it with ElevenLabs and adds the recording and
transcript to the General conversation. When ElevenLabs playback is enabled,
Echo's voice reply is also available to replay in the thread. Voice notes
can be up to 90 seconds and 4 MB. Echo stores the recordings on the host
alongside the General transcript. Resetting that conversation history also
removes its stored audio.

Choose **Appeler Echo** to use the live call. Echo alternates between
listening and speaking. On a narrow screen, **Onglets** opens the full-screen session directory.
Search by tab name or type, or select a Codex session to return to the thread.

During calls, the browser transcribes the microphone input. Browser support varies, and
recognition can send audio to the browser's speech provider. Echo uses your
configured ElevenLabs voice for chat replies when available and falls back
to the browser's voice otherwise. Codex status and final answers use the
browser's voice. Turning off Echo voice playback on the host keeps remote
chat replies silent.

Open **Options → Quotas d’utilisation** to see the last Codex, OpenRouter
and ElevenLabs balances reported by the host. A yellow Codex row indicates
that the session needs an answer or approval. An unknown status means
Echo could not identify the state of that pane.

### Explore the host

Open **Dossiers** from the session directory or choose **Explorer les
dossiers** from the top menu. Echo reads the host filesystem one folder at a
time, including hidden entries. Use **Parent**, a favorite, the home folder,
or **/** to navigate. You can also enter a path. Echo lists only the folders
the host user can read and traverse, using that user's normal permissions.
The explorer shows file names and directory structure. It does not open or
modify a file.

Ask Echo in your own words where you are, to explore another folder, or to
open a Shell or Codex tab there. Echo interprets the request using the
displayed directory and the open sessions. It asks for a more specific
target when needed, and reads back the directory before opening a tab by
voice. Exploring a directory leaves the working directory of existing
terminals intact.

### Work in a Codex session from your phone

Say **Open Codex in Atlas** to start a new session in a saved favorite folder,
or **Resume Codex Atlas** to reopen a saved Codex session with an exact session
ID. In French, say **Ouvre Codex dans Atlas** or **Reprends Codex Atlas**.
**Open Codex** uses General's directory.

1. Say **List sessions**, then **Select session 2** or **Select session Atlas**.
   In French, say **Liste les sessions**, then **Choisis la session deux**.
2. Say **Ask Codex** followed by your task, or **Demande à Codex** followed by
   your task in French. Echo reads the message, session, and directory back.
   Say **Confirm** or **Cancel**. If the composer is busy, waiting for input,
   or contains a draft, Echo keeps your message pending. Say **Confirm** again
   once the composer is free. Remote drafts expire after ten minutes.
3. Say **Read session 2** to hear the last saved answer. Say **Read the prompt
   from session 2** or **Lis la demande de la session deux** to hear a current
   question or permission request.
4. For a supported one-time permission menu, say **Approve once** or
   **Decline approval**. In French, say **Autorise une fois** or **Refuse
   l’autorisation**. Echo reads back the prompt and proposed decision. Say
   **Confirm** to apply it if the same prompt is still visible. Other menus
   and questionnaires can be handled directly in the native Codex session.

Successful chats with Echo are stored in General's conversation history.
Use `/history` in the TUI to see them. Remote Codex messages appear in
their native session. Stop the listener with **Ctrl-C** in its Shell tab.
Codex sessions stay open.
On the HTTPS page, check **Mémoriser cet appareil** before connecting
to stay signed in on that browser for 30 days, including after a listener
restart. Echo uses a secure browser cookie for this access. Choose **Se déconnecter** to remove it, or use the access code for one visit. Each
listener restart generates a new code for signing in from another browser.

## Share context from a Codex tab

Use `/tabs` to find the Codex tab's index, then `/capture <index>` to attach its recent terminal output to your next message. For a smaller excerpt, copy the passage you want to discuss into your Echo message. You can ask for a second opinion, a question to raise, or an explanation of what Codex just did.

Open **Echo tools → Watch**, or type `/watch` in the Echo chat panel, and select
a Codex tab. Choose **Ask Codex for a summary** and make sure its composer is
empty. Click **Paste request** in Echo or press Enter there. Echo pastes the
request into that pane and focuses Codex so you can send it. Echo shows the
summary automatically. If you leave Watch or the request takes more than
three minutes, reopen the same Watch tab and choose **Check for summary**.

Echo previews the reply identified by the markers in that request. Choose
**Edit** to revise the preview, **Back** to leave it unshared, or **Attach**
to include it with your next chat message or spoken turn. Use
**Remove attached excerpt** in Watch to cancel a pending attachment.

Use **Share recent excerpt** when exact terminal output matters. That option
previews up to 24 lines and 2,500 characters. Watch reads the selected pane
during a summary request or when you ask for an excerpt.

## Storage and data sent to services

Echo stores its conversations, summaries, personality, preferences, memories, and lorebooks in a local SQLite database under `.data` in the source checkout. The checkout ignores local dotenv files and the default data directory. Keep credentials in `.env.local` or the environment. If you set a custom `ECHO_DATA_DIR`, choose a location outside directories you plan to publish. Set `ECHO_DATA_DIR` to use a different directory. AWF stores each run in a private temporary directory that Echo removes when the turn ends.

The model provider receives the current message, the local clock and time zone, and the context Echo selects for that turn. For questions about system readings, it also receives the relevant measurements. That can include your personality, profile, project brief, relevant memories and lorebook entries, the rolling summary, recent messages, and terminal output you explicitly attach with `/capture <index>`. `/tabs` lists the available indices. Long conversations are shortened in the provider request so the current message fits, while the stored transcript stays intact. ElevenLabs receives the reply text when Echo plays a response and the recorded audio when Echo transcribes dictation or a call turn. Submitted transcripts go to the configured chat provider as messages.

With the default provider, AWF launches a read-only Codex session in the background. The compatible chat provider works from the context Echo supplies. Native Codex tabs use their ordinary CLI permissions and history.

### Spoken workspace and settings actions

Use a call or direct dictation to issue a spoken action. Say **Voice help** for
examples. To start listening automatically when the General chat first opens,
set `ECHO_VOICE_AUTOSTART=1` in your local Echo environment. This opts in to
microphone capture at startup and replaces the prerecorded greeting. Say
**End the call** to stop. A call listens again after playback finishes.

- Say **Where am I?**, **List open tabs**, **Switch to General**, or
  **Close tab 3**. Echo reads the target back before closing it. General stays
  open. **Open shell in /path/to/project** and **Open Echo chat in /path/to/project**
  use the current folder if you leave the path out.
- Say **Codex status** to hear whether each Codex tab is working, ready, waiting
  for input, holding a draft, or unavailable. Dictation, Watch and recaps send
  only when Echo recognizes a ready composer. If Codex is working when you
  confirm dictation, Echo keeps the message. Confirm again when ready.
- Say **Request a Watch summary**, **Read Watch summary**, or **Attach Watch
  summary** with the relevant Codex tab selected. Say **Daily** with a Codex tab selected to save its update in Echo.
- Say **List settings**, **Read voice settings**, **Set volume to 150 percent**,
  **Change theme to Graphite**, or **Hide usage quotas**.
- Say **Run** followed by a supported Echo command and its arguments, without
  the slash. Examples include **Run memory**, **Run memory-mode review**,
  **Run persona-import /path/to/persona.json**, **Run lorebooks**, **Run documents**,
  **Run discord off**, and **Run daily**. Echo reads the result and asks
  for confirmation before removing saved material or resetting conversations.
