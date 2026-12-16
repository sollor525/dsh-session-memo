# Session memos

[中文](README.md)

Remember sessions from any workspace, including remote ones, with a note about where to pick up next time, and get a Feishu reminder on the weekdays and time you choose.

## Install

Install from GitHub into the current profile:

```bash
dsh plugin --profile desktop add github:sollor525/dsh-session-memo
```

Pin a release when you want a fixed version:

```bash
dsh plugin --profile desktop add "github:sollor525/dsh-session-memo#v0.2.1"
```

For a `dsh web` deployment, replace `desktop` with that profile name. You can also install it from a local directory through **Plugins** > **Add plugin** in the DSH UI.

After installing, **Session memos** shows up under **Plugins**. Restart DSH (or reload the page) and the bookmark icon appears in the left sidebar.

## Three entry points

1. **Sidebar icon**: a new "Session memos" icon in the global panel list, after the built-in panels and the Feishu icon. Click it to open the memo panel in the main area.
2. **Session row button**: hover any session row; a bookmark button appears at its end. It reads "Add to memos" when the session is not tracked and "Remove from memos" when it is, with a second click needed to remove.
3. **Context menu**: right-click a session (or open its "…" menu) and pick "Add to memos / Remove from memos", placed between "Fork" and "Copy session ID". Use this one on touch devices.

A small bookmark after a row's time means the session is tracked. Results of add, remove, mark done and send-test appear as a short notice at the bottom center of the page, so they are visible without opening the panel.

## The memo panel

- Open memos are grouped by workspace; sessions from remote workspaces carry a "Remote" tag.
- Click the session title or "Open session" to jump back to that conversation.
- Notes save on blur, or press Ctrl+Enter.
- Each memo can have a target date; the panel shows how many days are left or how many days it is overdue.
- "Mark done" moves a memo to the completed group at the bottom; restore it any time.
- Delete needs two clicks (the button turns into "Confirm delete"), so a stray click cannot wipe a note.
- "Add session" searches every session by title, including collapsed workspaces and archived sessions.

## Feishu reminders

Configure it under **Reminder settings** in the panel. Pick one channel:

### Option 1: group custom bot (simplest)

1. Create a Feishu group (only you is fine) and add a custom bot to it.
2. Copy the webhook URL (`https://open.feishu.cn/open-apis/bot/v2/hook/xxxx`).
3. Choose "Group bot webhook" as the channel, paste the URL, and save.
4. If the bot enforces signature verification, fill in the secret too.
5. To mention yourself, put your Feishu open_id (`ou_...`) into the mention field.

### Option 2: self-built app direct message

1. Create an enterprise self-built app on the Feishu open platform with the bot capability and the `im:message:send_as_bot` scope.
2. Fill in App ID and App Secret, choose receiver type `email`, and enter your Feishu email.
3. Make sure the app is published to your tenant before the first send.

Save, then click "Send a test message" to see the outcome, including the failure reason.

### Scheduling rules

- Reminders only go out while "Enable scheduled reminder" is checked; days and time use the local time of the machine running DSH.
- At the chosen time, open memos are sent as one message. With "Skip when nothing is open", an empty list sends nothing.
- A day when DSH is not running is skipped; a missed same-day reminder is sent once after the next start, and never twice in one day.
- Failed sends retry after 1, 5 and 15 minutes, then give up for that day; the reason is shown in settings.
- "Send one now" triggers the same message manually and does not consume that day's scheduled slot.

## Version and updates

The settings view ends with a **Version and updates** section: it shows the current version, and **Check for updates** asks the GitHub repository for its latest tag and reports **Up to date** or **Version X.Y.Z is available**. When a newer version exists you can open the release page or copy the upgrade command.

DSH's own update check only covers plugins installed from npm. This plugin ships on GitHub (the package with the same name on npm belongs to another author), so the plugin checks `sollor525/dsh-session-memo` tags itself.

- Installed from GitHub: run the copied command, then restart DSH.
- Installed from a local directory (linked): run `git pull` in the source directory, then restart DSH.

## Data and secrets

- Memo data lives in `~/.dsh/memo/state.json` (or under `DSH_HOME` when set) and is safe to back up.
- Feishu secrets live in DSH's credential store, never in the memo file and never returned to the page; the UI only shows whether a value is configured plus the last 4 characters of the webhook URL.
- When the DSH profile has no secret store available, secrets fall back to the data file and the settings page says so.

## How it works

The plugin has two parts: code that runs inside the DSH process (data, Feishu delivery, timing) and code that runs in the web page (the interface).

- Code that runs in the DSH process (`index.js`): registers the `/api/dsh-memo/*` routes on `webServer`, reads and writes `~/.dsh/memo/state.json`, checks every 30 seconds whether a reminder is due in local time, waits at most 15 seconds for Feishu, and renames a corrupt data file before starting empty.
- Code that runs in the web page (`client.js`): a plain JavaScript module written in DSH's page-plugin format (`window.__ModuleLoader__.load`) that puts the interface into DSH's reserved locations: `sidebar.panellist` (sidebar icon), `main` (panel in the main area), `sidebar.workspaces.session.row.action` (session row button), `sidebar.session.row.trailing` (session row mark), `contextMenu.icon` plus `contextMenus` (context menu), and `shell.overlay` (notice at the bottom of the page).
- Colors come only from `--dsw-alias-*` theme tokens, so light and dark themes follow DSH; text goes through DSH's locale service with built-in Chinese and English.

## Development

```bash
pnpm install     # react / react-dom are only needed by the tests
pnpm test        # checks for the DSH-process part first, then for the page part
```

- `test/host.test.mjs` runs the plugin code that executes inside the DSH process against a fake `ctx` and a local HTTP server standing in for Feishu: 46 checks covering the memo create, read, update and delete paths, saving to disk, request-origin checks, webhook signing, app messages, scheduled catch-up and de-duplication, and recovery from a corrupt data file.
- `test/client.test.mjs` renders the real page components with React 18 server rendering: 54 checks covering the interface locations it registers into, the context-menu item, the panel, the settings and add-session views, icons, theme tokens and page sizes.

Editing is live for a locally linked install: restart DSH to load changes to the DSH-process code, or just reload the page when only `client.js` changed.

## Limitations

- Runs on DSH 0.3.x (verified on 0.3.0-rc.2) and 0.2.2.
- The memo panel is global rather than per session, so switching sessions never loses it.
- Deleting a memo removes only the record; the session is untouched. If its workspace is deleted or the session is archived, the title falls back to "Session is no longer listed".
- Reminder messages are plain text without deep links; open DSH and click the session title in the panel instead.
- Opening a session from the panel makes the main area switch back to the conversation, which remounts it, so it feels slightly slower than clicking a session row while already in the conversation.

## License

[MIT](LICENSE)
