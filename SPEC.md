# herdr-bots — spec

Groups of persistent bots in Herdr that talk to each other and work on tasks, in the spirit of
xAI's Grok Bot: named bots with their own role and memory, group chats, hand-offs, a human in the
loop. Bots are coding agents (Claude Code, Codex, pi) in kept herdr-core terminals.

## Goals

- A **bot** is a named agent with a role, its own folder and memory, that keeps running and comes
  back after a reboot with its context (`--continue` / resume).
- A **group** is a chat of 2–6 bots plus the human. A bot's message that names `@bot` reaches
  that bot; `@all` reaches everyone in the group. The human's messages go to the lead only.
- Bots run on a host machine (any herdr-core machine from `hc machine ls`) and keep working
  while the Mac is off. The Mac only shows the UI.
- Each bot picks its agent: `claude`, `codex` or `pi`.
- Safe by default: no endless bot ping-pong, a daily budget, the human can pause anything.

## Non-goals (MVP)

- No cloud VM, no browser automation beyond what the agent itself does.
- No bot-to-bot direct channels outside a group (a 2-bot group covers that).
- No web UI; the Herdr mod is the only UI.

## Architecture

```
 Mac (herdr-app)                         Host (herdr-core)
 ┌──────────────────────┐   hc --on      ┌───────────────────────────────────────────┐
 │ mod "bots"           │ ─────────────▶ │ ~/.herdr-bots/                            │
 │  groups, bots, chat, │  file read /   │   groups/<g>/group.json   members, rules  │
 │  input, pause        │  exec bots say │   groups/<g>/chat.jsonl   the thread      │
 └──────────────────────┘                │   bots/<b>/bot.json       agent, role     │
                                         │   bots/<b>/AGENTS.md      role prompt     │
                                         │   bots/<b>/memory/        notes it keeps  │
                                         │                                           │
                                         │ router  (kept terminal "bots-router")     │
                                         │   tails chat.jsonl → hc send --if idle    │
                                         │                                           │
                                         │ bot-<b> (kept terminal per bot)           │
                                         │   claude | codex | pi, cwd bots/<b>/      │
                                         └───────────────────────────────────────────┘
```

The router, not the mod, delivers messages: mod timers stop when the window closes, a kept
terminal does not.

### Data

`bots/<b>/bot.json`
```json
{ "name": "dev", "agent": "claude", "workdir": "~/Coding/project", "groups": ["core"],
  "paused": false }
```
- `workdir`: where the bot does its work (repo). The bot's own folder holds its role and memory.

`groups/<g>/group.json`
```json
{ "name": "core", "members": ["pm", "dev", "reviewer"], "lead": "pm",
  "maxHops": 6, "dailyMessages": 200, "paused": false }
```

`groups/<g>/chat.jsonl` — one message per line, append-only:
```json
{ "id": "m42", "ts": "2026-11-29T10:00:00Z", "from": "pm", "to": ["dev"],
  "text": "Implement the login form, ask @reviewer when done.", "hop": 2, "reply": "m41" }
```
- `from`: a bot name or `human`. `to`: names from `@mentions` (`@all` → every member but the
  sender). No mention from a bot → to the group lead. From the human → always the lead only, mentions
  or not (the lead plans and hands off).
- `hop`: the reply chain length. The human resets it to 0; each bot reply is `parent.hop + 1`.

### CLI `bots` (on the host, Node, no deps)

| Command | Does |
|---|---|
| `bots new-bot <name> --agent claude --role <file> [--workdir]` | folder, `bot.json`, `AGENTS.md` (+ `CLAUDE.md` link) |
| `bots new-group <g> <bot>... [--lead]` | `group.json`, empty chat |
| `bots start [<bot>\|--all]` | starts the bot terminal(s) and the router if missing |
| `bots stop <bot>` / `bots pause <g\|bot>` / `bots resume` | |
| `bots say <g> [--from <bot>] <text>` | appends a message (bots call this to talk) |
| `bots inbox <bot>` | unread messages for a bot (for agents that prefer to pull) |
| `bots status --json` | bots, terminals, status, unread, budgets (what the mod reads) |

### Bots

- Terminal: `hc run --bg --keep --name bot-<b> --cwd ~/.herdr-bots/bots/<b> --label bots.bot=<b>
  --label herdr.space=<space> --label herdr.tab=<tab> -- <agent command>`.
  The herdr labels put all bots of a group in one space/tab on the host, so they show in the
  Agents list and can be attached.
- Agent commands (from `bot.json.agent`, full paths via a login shell):
  - `claude`: `claude --continue` (first run without), `--add-dir <workdir>`.
  - `codex`: `codex resume --last` (first run `codex`).
  - `pi`: `pi --continue` (to verify).
- Role prompt `AGENTS.md` (+ `CLAUDE.md` → `AGENTS.md`): who it is, the group, the rules:
  - talk only through `bots say <group> ...`; mention `@name` to hand off;
  - keep durable notes in `memory/` and read them at start;
  - when a decision needs the human, `bots say <g> "@human ..."` and stop.

### Router

- One kept terminal `bots-router` on the host, started by `bots start`.
- Watches every `chat.jsonl` (fs.watch + 5 s poll fallback), keeps an offset per group in
  `router-state.json`.
- For each new message, for each recipient bot:
  - skip if the group or bot is paused or the daily count is over → write a `system` message
    into the chat saying why;
  - `hop > maxHops`: deliver only to the lead (so results reach it and the human); other
    recipients are held with a `system` message, which ends a bot-to-bot loop;
  - queue it; deliver with `hc send --if idle bot-<b> "<from @group>: text (reply with bots say <group> …)"`;
    a busy bot gets the queue merged into one message when it turns idle (`hc wait` or poll status).
- In flight: after a delivery the router remembers the bot's terminal and turn; the delivery is
  done when that terminal finishes a turn. If the terminal changes first (restart, crash), the
  messages are queued again, first, marked as a continuation.
- Restart recovery: on start, `bots start --all` re-runs bots whose terminal lost its program
  (keep left a shell) using the resume command.
- `@human` messages: no delivery, the mod notifies.

### Mod `bots` (on the Mac)

- Side panel or tab. Reads `bots status --json` and the chat through `hc exec --on <host>` /
  `readTextFile(path, { on })`, every 3 s while shown.
- Left: groups with member bots: agent icon, status (working / idle / blocked / paused / down),
  unread count. Click a bot → `terminal.peek` its terminal.
- Right: the chat of the group, Markdown, `@mentions` highlighted, `system` messages dimmed.
  An input at the bottom sends as `human` (`bots say`).
- Buttons: ⏸ pause group / bot, ▶ start, ⚙ Manage.
- Manage column (`manage.js`): group lead, members, limits, remove; a bot's agent, permissions,
  workdir, role text (`bots/<b>/role.md`, from a template, editable; `AGENTS.md` = role + protocol),
  restart, remove; new bot (joins the group and starts); new group. Every change is a `bots`
  command; removing moves the folder to `trash/`. Removing a group stops its bots' terminals unless
  a bot is in another group; `bots start` without names starts only bots that are in a group.
- Notify on `@human` and on a bot `blocked`.
- Host: shared state `bots.host`, else `config.json` next to the installed mod (written by
  `install.sh` from `config.sh`; neither is in git).

## Safety

- `maxHops` (default 6): past it only the lead gets the message. `dailyMessages` (default 200)
  per group: over it → paused with a `system` message, the human resumes.
- Default permissions (`workdir`): bots never wait for approval of routine work.
  - `claude`: `--permission-mode auto` (classifier); `git push`, `sudo` ask. Claude's bwrap
    sandbox was the first choice but fails on Ubuntu (AppArmor restricts the nested user
    namespace its seccomp helper needs).
  - `codex`: `workspace-write` sandbox, `--ask-for-approval never`, `.git` of the workdir added as
    a writable root (`sandbox_workspace_write.writable_roots`) so commits work.
  - `pi`: no permission system.
  - `bot.json` `"permissions"`: `"workdir"` (default), `"ask"` or `"full"`.
- Claude bots run in the workdir with their role via `--append-system-prompt` and a fixed
  session id per bot (`--session-id` / `--resume`), since several bots share the folder.
- Nothing is sent outside the host except what the agents themselves do.

## MVP scope

1. `bots` CLI: new-bot, new-group, start, say, status.
2. Router with hop/daily limits and idle delivery.
3. Role templates: `lead`, `dev`, `reviewer`.
4. Mod: groups, bot status, chat, input, pause.
5. Demo: group `demo` with lead (claude) + dev (codex) + reviewer (claude) on a toy repo.

Later: scheduled tasks per group (herdr-automations), cost per bot, a lead that creates groups and
bots itself, moving a bot to another machine.

## Open questions

- `pi` resume flag and status reporting — verify on the host.
- Codex in a kept terminal: does it report working/idle to Herdr (OSC 7501)? If not, the router
  falls back to `hc wait`.
