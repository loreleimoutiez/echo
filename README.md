<img width="2172" height="724" alt="echo" src="https://github.com/user-attachments/assets/1f02335f-7f9c-414c-b4d9-bd95bfac9ef2" />


# Echo

Echo is a terminal user interface (TUI) for an AWF-powered work partner that remembers your project context. Open the same project directory to pick up the conversation with its saved vision, reference notes, and relevant memories. You can think through a decision without repeating the background every time.

Give Echo a personality and talk about whatever is on your mind, at work or outside it. Echo chats, interactive shells, and native Codex sessions live in separate tabs in the same workspace.

## What can I use Echo for?

- **Pick up a conversation later.** Talk about a hobby, an idea, or how your day went. If you want Echo to remember a lasting preference or interest, save it explicitly or let Echo save it automatically. You can review, edit, or remove it later.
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

On the first interactive install, Echo offers to add a shortcut to your desktop if it finds a desktop folder. Run `./install.sh --desktop` to add it explicitly, or `./install.sh --no-desktop` to skip it.

Keep the source checkout in place. See the [installation guide](docs/guide.md#install-and-update) for updates and launching directly from the checkout.

## Your first conversation

Type a message and press **Enter**. Start with a few details that will help Echo work and talk with you the way you want.

### Make Echo yours

- `/identity Be direct and warm. Ask one question at a time and explain tradeoffs when they matter.`
- `/profile I work on several small products. I prefer concrete examples and short summaries.`
- `/personal I love watching clouds on evening walks.`

You can then talk naturally. Try “I saw a cloud that looked like a dragon today” or “How could we compare these two ideas without spending a week building both?” Use `/memory` to review what Echo remembers or proposes. You can also [import a personality in Markdown or JSON](docs/guide.md#personality-and-lorebooks).

### Give Echo a project to work with

Run `echo-tui assistant ~/projects/trail-notebook` from a shell, substituting an existing project directory. In that Echo tab, try:

```text
/vision Build a field notebook that volunteer teams can use without reception.
/remember We chose local-first storage because cell coverage is unreliable.
/reference Field constraints | maps, sync | Offline maps are required. Conflict resolution is still open.
What are the smallest tests that would tell us whether the offline design is good enough?
```

When you return to that directory later, ask “What did we decide about storage, and what is still open?” Echo uses the saved project context and relevant approved memories. Use `/handoff` if you want to turn the discussion into a brief for Codex.

### Use the chat and workspace controls

- Click the tabs in the top tmux bar to switch between Echo, Shell, and Codex. In Echo, click **Workspace** or press **F5** to open the launcher. Pick **Echo** or **Shell**, then enter a folder or press Enter to use the current one. Run `codex` from a shell or use **Ctrl-b Shift-c** for a dedicated Codex tab. Shell and Codex tabs keep the main Echo conversation visible in a side panel.
- Click **Settings** or press **F6** to view or change your persona, review memories and proposals, and preview, activate, or export lorebooks. See the [customization controls](docs/guide.md#personality-and-lorebooks).
- In **Settings → Theme**, choose from 26 color pairs, swap its main colors with **Invert colors**, or set a custom accent.
- Add a path directly from **Workspace → Favorites → Add folder favorite**. Click **Workspace → Leave Echo** and reopen Echo to return to your live tabs. After a machine restart, Echo reopens the last workspace from disk and resumes Codex chats when their session IDs are available.
- **Settings → Display** shows or hides the system summary and provider quotas. Both are off by default. Open **Workspace → System** to see disk and RAM usage, available CPU and GPU temperatures, and provider quotas.
- Choose **Settings → Reset conversations** or type `/reset-conversations`. Read the warning, then type exactly `RESET CONVERSATIONS` and press Enter. Escape or **Cancel** keeps your data. The reset clears Echo transcripts, summaries, and conversation metadata across all directories in the current Echo data store. It keeps persona, settings, profile, scoped memories, project vision, reference cards, lorebooks, and native Codex sessions.
- Scroll the chat with the mouse wheel or **Page Up / Page Down**. Drag to copy a passage or use `/copy` for the latest reply. If a request fails, choose **Retry** or **Edit message**. **F1** opens help.
- With [voice configured](docs/guide.md#voice-playback), use **F2** to dictate and review, **F4** to dictate and send, or **F3** for a simulated call. Use `/voice` to toggle automatic playback.
- Press **Ctrl-b**, release it, then press **t** for a shell, **Shift-c** for Codex, **e** for another Echo tab, or **w** to choose a tab. Press **Ctrl-b**, then **comma** to rename the active tab, or right-click a tab and choose **Rename**.

## Which model replies?

Echo uses Codex by default through its AWF workflow, even when you only have an Echo tab open. That uses the quota of the account signed into Codex.

You can use OpenRouter or another Chat Completions provider for **conversations with Echo**. Set these values in `.env.local` at the root of the Echo checkout, then run `/reload` from Echo if it is already running.

```dotenv
ECHO_CHAT_PROVIDER=openai-compatible
ECHO_CHAT_BASE_URL=https://openrouter.ai/api/v1
ECHO_CHAT_MODEL=your-provider-model-id
ECHO_CHAT_API_KEY=your-provider-api-key
```

The selected provider receives your message and relevant context. Echo keeps its personality and memory locally. Native Codex tabs and `/handoff` continue to use Codex. For endpoint options, quotas, and how to switch back, see the [model setup guide](docs/guide.md#choose-a-conversation-model).

## Landing page preview

Run `node site/server.mjs` from the checkout and open [the local preview](http://127.0.0.1:4173/). English is available at `/` and French at `/fr`. The server binds to loopback and serves only the landing page and its assets. Set `ECHO_SITE_PORT` to change the preview port.

## User guide

- [Save a daily handover from your Codex tabs](docs/guide.md#save-an-end-of-day-recap)
- [Workspace, named favorites, and session restoration](docs/guide.md#use-the-workspace)
- [Memory and project context](docs/guide.md#keep-and-review-memories)
- [Import a personality or lorebook](docs/guide.md#personality-and-lorebooks)
- [Set up microphone input, simulated calls, and voice playback](docs/guide.md#voice-playback)
- [Open, dictate to, and listen to Codex by voice](docs/guide.md#use-codex-by-voice)
- [Show Echo activity on Discord](docs/guide.md#discord-activity)
- [Send a reviewed brief to Codex](docs/guide.md#hand-off-a-brief-to-codex)
- [Ask Echo about a passage from Codex](docs/guide.md#share-context-from-a-codex-tab)
- [Local storage and data sent to services](docs/guide.md#storage-and-data-sent-to-services)
