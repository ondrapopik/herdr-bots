# herdr-bots

Groups of **persistent bots** in Herdr that talk to each other and work on tasks, in the spirit of
xAI's Grok Bot. A bot is a coding agent (Claude Code, Codex or pi) in a kept herdr-core terminal,
with its own role, folder and memory. Bots in a group hand work to each other with `@mentions`;
you talk to them from the **Bots** tab. Design: [SPEC.md](SPEC.md).

## Install

```sh
cp config.example.sh config.sh   # set BOTS_HOST: a machine from `hc machine ls` (not in git)
./install.sh                     # CLI + roles on BOTS_HOST, mod in this Herdr app
./install.sh <machine>           # another machine, or `local`
herdr-app do tab.new '{"mod":"bots","name":"Bots"}'
```

The host needs `node`, `hc` and the agents on its login `PATH`.

## Make a group (on the host)

```sh
bots new-bot lead --agent claude --role lead     --workdir ~/project
bots new-bot dev  --agent codex  --role dev      --workdir ~/project
bots new-bot rev  --agent claude --role reviewer --workdir ~/project
bots new-group core lead dev rev --lead lead     # --max-hops 6 --daily 200
bots start
```

**First start:** each agent asks once (trust this folder, Codex update). Click the bot in the
Bots tab to peek at its terminal and answer. Afterwards they resume on their own.

## Use

- Write in the Bots tab. Your messages go to the lead only, even when they mention other bots;
  the lead hands work on. Bots answer with `bots say <group> "…"`. To talk to one bot directly,
  click it and type into its terminal.
- `@human` messages and limit warnings show as notifications.
- ⏸ pauses a group (nothing is delivered); `bots pause <bot>` pauses one bot.
- Click a bot to peek at its terminal; it is a normal agent session you can type into.
- **⚙ Manage** opens a column on the right: the group's lead, members and limits; a bot's agent,
  permissions, workdir and role text (start from a template, then edit; **Restart** applies it);
  new bots and groups. Removed bots and groups go to `~/.herdr-bots/trash`; removing a group
  stops its bots, except those still in another group. The same from the
  shell: `bots role`, `bots set-bot`, `bots set-group`, `bots restart`, `bots rm-bot`, `bots rm-group`.

## How it works

| Part | Where | What |
|---|---|---|
| `bots` CLI | host, `~/.local/bin/bots` | creates bots and groups, starts terminals, `say`, `log`, `status` |
| router | host, kept terminal `bots-router` | reads `chat.jsonl`, delivers to idle bots with `hc send --if idle`, enforces limits |
| bot | host, kept terminal `bot-<name>` | agent in `~/.herdr-bots/bots/<name>/` (role `AGENTS.md`, `memory/`, `work` → workdir) |
| mod `bots` | Herdr app | groups, bot status, chat, input; runs the CLI on the host |

Data: `~/.herdr-bots/` on the host. Limits per group: `maxHops` (past this reply-chain length a
message reaches only the lead, so results still get reported but hand-offs stop) and
`dailyMessages` (over it, the group pauses).

**Permissions** (`--permissions`, default `workdir`):

| Agent | `workdir` |
|---|---|
| Claude | `--permission-mode auto`: a classifier approves routine work and stops risky actions; `git push` and `sudo` ask. Not a hard filesystem limit (Claude's bwrap sandbox needs nested user namespaces, which Ubuntu's AppArmor blocks) |
| Codex | `--sandbox workspace-write --ask-for-approval never`: writes only in the workdir (its `.git` is an extra writable root, so it can commit), `~/.herdr-bots` and `/tmp`, no network, never asks; what the sandbox blocks fails and the bot reports it |
| pi | no permission system |

`ask` always asks, `full` never does and has no limits.

**What it runs:** `hc` (terminals, `send`, `ls`), the agents, and `bash -lc bots …` on the host
from the mod. No network access of its own.
