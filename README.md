# Echo

Echo is a Linux terminal user interface (TUI) for working alongside an
AWF-powered assistant. Echo has a configurable personality, remembers your
preferences and project decisions, and can talk with you by text or voice.

Echo fills the window when you’re just chatting. Open a shell or a native
Codex session and your conversation moves to the right, where you can keep
talking while you work.

## Features

- **Keep the context.** Use General for everyday conversation and open a project
  chat for a particular folder. Give Echo a project brief, attach a PDF, or
  import a personality or lorebook. Review and edit what Echo remembers.
- **Work alongside Codex.** Run native Codex sessions, share a summary through
  Watch, or review an Echo brief before handing it to a new Codex tab.
- **Pick up later.** Return to live tabs after closing the terminal. After a
  restart, Echo restores saved tabs and resumes Codex sessions it can identify.
  Use the two cups in the tab bar for the morning recap and Echo tools.
- **Use your voice when it suits you.** With ElevenLabs configured, dictate a
  message, play a reply, or start a simulated call. You can also ask which
  Codex tab needs your attention, dictate to it, and listen to its reply.

## Installation

The installer requires Git, Node.js 22.13 or newer, npm, tmux 3.4 or newer,
AWF, and the Codex CLI. Run `codex login` to use Echo’s default chat model.

```sh
git clone https://github.com/loreleimoutiez/echo.git
cd echo
./install.sh
```

The installer works without `sudo`. It adds `echo-tui` to `~/.local/bin`
and Echo to your application menu. On the first interactive installation it
offers a desktop shortcut. Keep the checkout in place so the launchers can
find it. See the [installation and update guide](docs/guide.md#install-and-update).

## Usage

Open **Echo** from the application menu or run `echo-tui` in a terminal.
Use `~/.local/bin/echo-tui` if the command is missing from your PATH.

### Start a conversation

General stays open for everyday conversation. Type a message and press
**Enter**. Try one of these commands to shape the conversation.

```text
/identity Be direct and warm. Ask one question at a time.
/profile I prefer concrete examples and short summaries.
/personal I love watching clouds on evening walks.
```

### Open a project

Choose **Workspace → New Echo tab** and enter an existing project path. You can
also run `echo-tui assistant ~/projects/trail-notebook` from a shell, replacing
the example path with your project folder. Send each example on its own.

```text
/vision Build a field notebook that volunteer teams can use without reception.
/remember We chose local-first storage because cell coverage is unreliable.
What should we test first to find out if offline sync works?
```

Return to the same folder and ask what you decided. Use **Settings → Memory**
to review saved memories or `/handoff` to draft a brief for Codex.

### Find the main controls

| Control | What it opens |
| --- | --- |
| **Workspace** or **F5** | Project chats, shells, favorite folders, system information, and open work tabs |
| **Settings** or **F6** | Personality, memories, lorebooks, the theme presets, voice, and display options |
| **Left cup** or **Ctrl-b**, then **Shift-m** | Morning recap in the selected native Codex tab |
| **Cup beside Echo** or **Ctrl-b**, then **Shift-r** | Watch and the end-of-day recap saved in the selected Echo chat |
| **F1** | Chat shortcuts and slash commands |

Open a shell in the project folder and run `codex resume` to resume a specific
Codex conversation. Close the terminal window to leave the workspace running,
or use **Ctrl-b**, then **d**, to detach.

## Choose a model or set up voice

Echo uses Codex by default through its AWF workflow. For Echo chat you can
choose OpenRouter or another Chat Completions provider. Native Codex tabs
keep their own model and settings. Echo stores its conversation and memory
locally and sends relevant context to the configured provider for each turn.
See [model setup](docs/guide.md#choose-a-conversation-model) and
[what Echo shares with services](docs/guide.md#storage-and-data-sent-to-services).

Voice is optional. With [ElevenLabs set up](docs/guide.md#voice-playback),
use **F2** to dictate and review, **F4** to dictate and send, or **F3** to call.

## Use Echo from your phone

Echo Remote connects your browser to the Echo workspace running on your
Linux computer. Chat with the same Echo, send voice notes, start a call,
browse folders, and work with the Codex tabs already open on the host.

Run `echo-tui remote` in a dedicated Shell tab inside Echo. For phone access,
[Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) is
one way to provide a private HTTPS address. See [Echo Remote setup and
troubleshooting](docs/guide.md#talk-with-echo-remotely).

## User guide

- [Workspace, restoration, and shortcuts](docs/guide.md#use-the-workspace)
- [Memory, personality, lorebooks, and PDFs](docs/guide.md#keep-and-review-memories)
- [Watch and share context from Codex](docs/guide.md#share-context-from-a-codex-tab)
- [Save an end-of-day recap](docs/guide.md#save-an-end-of-day-recap)
- [Use Codex by voice](docs/guide.md#use-codex-by-voice)
- [Use Echo Remote with Tailscale](docs/guide.md#connect-a-phone-with-tailscale)
- [Themes and display](docs/guide.md#customize-the-theme)

## Landing page preview

Run `node site/server.mjs` from the checkout and open the
[local preview](http://127.0.0.1:4173/). English is available at `/` and French
at `/fr`. Set `ECHO_SITE_PORT` to change the loopback preview port.
