# Echo

Echo is a terminal user interface (TUI) for talking with a companion alongside shell and native Codex tabs. Give Echo a personality, talk about whatever is on your mind, and choose what it remembers. Its full-screen chat has a scrollable conversation, a fixed message composer, and built-in keyboard help.

## What can I use Echo for?

- **Pick up a conversation later.** Talk about a hobby, an idea, or how your day went. If you want Echo to remember a lasting preference or interest, save it or approve a suggestion.
- **Keep project context handy.** Give Echo a project brief and reference notes so it can help you think through an idea without needing the same background every time.
- **Move from a conversation to a task.** Ask Echo to draft a brief, review it, then send it to a new Codex tab in the directory you choose.
- **Keep your terminals together.** Open shells or regular Codex sessions next to Echo and switch between them without closing the conversation.

## Get started on Linux

You need Node.js 22.13 or newer, npm, tmux 3.4 or newer, [AWF](https://github.com/awf-project/cli), and [Codex CLI](https://developers.openai.com/codex/cli). Run `codex login` if you plan to use Codex for chat or handoffs.

```sh
git clone https://github.com/loreleimoutiez/echo.git
cd echo
./install.sh
```

The installer runs `npm ci`, adds the `echo-tui` command to `~/.local/bin`, and puts **Echo** in your application menu. It works without `sudo`. Open **Echo** from the menu or run `echo-tui` from the directory you want to use. If the command is missing from your PATH, run `~/.local/bin/echo-tui`.

Keep the source checkout in place. See the [installation guide](docs/guide.md#install-and-update) for updates and launching directly from the checkout.

## Your first conversation

Type a message and press Enter. Try `/identity Be curious, direct, and playful` to set a style, or `/personal I like talking about astronomy` to save a preference. Use `/memory` to review what Echo remembers and **F1** or `/help` to open the command list. Press **Escape** to close help. Use the arrow keys or Page Up and Page Down to scroll the transcript while keeping your draft.

Press **Ctrl-b**, release it, then press **t** for a shell, **Shift-c** for native Codex, or **e** for another Echo tab. Press **w** after **Ctrl-b** to choose a tab.

## Which model replies?

Echo uses Codex by default through its AWF workflow, even when you only have an Echo tab open. That uses the quota of the account signed into Codex.

You can use OpenRouter or another Chat Completions provider for **conversations with Echo**. Set these values in `.env.local` at the root of the Echo checkout, then reopen the Echo tab.

```dotenv
ECHO_CHAT_PROVIDER=openai-compatible
ECHO_CHAT_BASE_URL=https://openrouter.ai/api/v1
ECHO_CHAT_MODEL=your-provider-model-id
ECHO_CHAT_API_KEY=your-provider-api-key
```

The selected provider receives your message and relevant context. Echo keeps its personality and memory locally. Native Codex tabs and `/handoff` continue to use Codex. For endpoint options, quotas, and how to switch back, see the [model setup guide](docs/guide.md#choose-a-conversation-model).

## User guide

- [Memory and project context](docs/guide.md#keep-and-review-memories)
- [Import a personality or lorebook](docs/guide.md#personality-and-lorebooks)
- [Set up ElevenLabs and voice playback](docs/guide.md#voice-playback)
- [Send a reviewed brief to Codex](docs/guide.md#hand-off-a-brief-to-codex)
- [Local storage and data sent to services](docs/guide.md#storage-and-data-sent-to-services)
