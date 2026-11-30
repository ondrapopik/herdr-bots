// The Manage column of the Bots tab: the selected group (lead, members, limits), one bot
// (agent, permissions, workdir, role text), a new bot and a new group. Every change is a
// `bots …` command on the host; the next status poll shows the result.

import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";

const AGENTS = ["claude", "codex", "pi"];
const PERMS = ["workdir", "ask", "full"];
const PERM_TIP = {
  workdir: "Works without asking; Codex is sandboxed to the workdir, Claude runs in auto mode",
  ask: "The agent asks before commands",
  full: "No limits and no questions",
};

export class Manager {
  // owner: the Bots view (sh, act, refresh, status, sel)
  constructor(owner) {
    this.o = owner;
    this.bot = null;          // bot being edited
    this.roleFor = null;      // bot whose role text is in the editor
    this.groupFor = null;     // group whose limits are in the inputs
    this.confirm = null;      // a destructive button waiting for its second click
    this.hops = InputState.new({ placeholder: "6" });
    this.daily = InputState.new({ placeholder: "200" });
    this.workdir = InputState.new({ placeholder: "~/project" });
    this.role = TextareaState.new({ placeholder: "Who this bot is and how it works…" });
    this.role.set_auto_grow(12, 60);
    this.newName = InputState.new({ placeholder: "name (a-z 0-9 - _)" });
    this.newWorkdir = InputState.new({ placeholder: "workdir, e.g. ~/project" });
    this.newAgent = "claude";
    this.newRole = "dev";
    this.newPerm = "workdir";
    this.newInGroup = true;
    this.groupName = InputState.new({ placeholder: "group name" });
    this.groupMembers = new Set();
  }

  // After each status poll: keep the forms on things that still exist, fill them when the
  // selection changes (never while you type in them).
  sync(cx) {
    const s = this.o.status, g = this.group();
    if (!s) return;
    if (g && this.groupFor !== g.name) {
      this.groupFor = g.name;
      this.hops.set_value(String(g.maxHops));
      this.daily.set_value(String(g.dailyMessages));
      const lead = s.bots.find((b) => b.name === g.lead);
      if (lead && !this.newWorkdir.value()) this.newWorkdir.set_value(lead.workdir);
    }
    if (this.bot && !s.bots.some((b) => b.name === this.bot)) this.bot = null;
    if (!this.bot && g) this.bot = g.lead;
    if (this.bot && this.roleFor !== this.bot) this.loadBot(cx, this.bot);
  }

  group() { return this.o.status?.groups.find((x) => x.name === this.o.sel) ?? null; }
  botInfo(n) { return this.o.status?.bots.find((b) => b.name === n) ?? null; }

  loadBot(cx, name) {
    this.bot = name;
    this.roleFor = name;
    this.workdir.set_value(this.botInfo(name)?.workdir ?? "");
    this.role.set_value("");
    cx.spawn(async (cx) => {
      const r = await this.o.sh('bots role "$1"', [name]).catch(() => null);
      if (r?.code === 0 && this.roleFor === name) this.role.set_value(r.stdout.trimEnd());
      cx.notify();
    });
  }

  // Run a bots command, then refresh; `after` runs on success (e.g. reload the role text).
  run(cx, script, args, label, after) {
    this.confirm = null;
    this.o.act(cx, script, args, label, after);
  }

  // Destructive buttons need a second click.
  twice(cx, key, fn) {
    if (this.confirm === key) { this.confirm = null; fn(); }
    else { this.confirm = key; cx.notify(); }
  }

  // ---------- render ----------
  render(t) {
    const g = this.group();
    const col = v_flex().id("bots-manage").size_full().min_w(0).min_h(0).border_l(1).border_color(t.border)
      .bg(t.chrome ?? t.surface);
    col.child(h_flex().h(40).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
      .child(div().font_semibold().child("Manage"))
      .child(div().flex_1())
      .child(this.o.button(t, "m-close", "✕", (cx) => { this.o.manage = false; cx.notify(); }, "Close")));
    const body = v_flex().id("bots-manage-body").flex_1().min_h(0).overflow_y_scrollbar().px(12).pb(16).gap(6);
    if (g) this.groupSection(t, body, g);
    if (this.bot && this.botInfo(this.bot)) this.botSection(t, body, this.botInfo(this.bot), g);
    this.newBotSection(t, body, g);
    this.newGroupSection(t, body);
    return col.child(body);
  }

  heading(t, text) {
    return div().mt(12).pb(4).border_b(1).border_color(t.border).text_size(11).font_semibold().text_color(t.dim).child(text.toUpperCase());
  }
  label(t, text) { return div().mt(4).text_size(11).text_color(t.dim).child(text); }
  field(t, state, w) {
    const el = div().min_w(0).child(Input.new(state).h(26).px(6).rounded(5).border_1()
      .border_color(t.input ?? t.border).bg(t.background).text_size(12).text_color(t.foreground));
    return w ? el.w(w).flex_none() : el.flex_1();
  }
  chip(t, id, text, active, onClick, tip) {
    return div().id(id).px(8).h(22).flex().items_center().rounded(11).border_1().text_size(12).cursor_pointer()
      .border_color(active ? (t.accent ?? t.foreground) : t.border)
      .when(active, (el) => el.bg((t.selected ?? t.raised)))
      .text_color(active ? t.foreground : t.dim)
      .hover((s) => s.bg(t.hover ?? t.raised))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .on_click((_e, cx) => onClick(cx)).child(text);
  }
  chips(t, id, values, active, onClick, tips = {}) {
    const row = h_flex().gap(4).flex_wrap();
    for (const v of values) row.child(this.chip(t, `${id}-${v}`, v, v === active, (cx) => onClick(cx, v), tips[v]));
    return row;
  }
  check(t, id, text, on, onClick, extra) {
    return h_flex().id(id).h(24).gap(8).items_center().rounded(5).px(4).cursor_pointer()
      .hover((s) => s.bg(t.hover ?? t.raised)).on_click((_e, cx) => onClick(cx))
      .child(div().size(14).flex_none().rounded(3).border_1().border_color(on ? (t.accent ?? t.foreground) : t.border)
        .when(on, (el) => el.bg((t.accent ?? t.foreground))).flex().items_center().justify_center()
        .text_size(10).text_color(t.background).child(on ? "✓" : ""))
      .child(div().flex_1().min_w(0).truncate().text_size(12).child(text))
      .when(Boolean(extra), (el) => el.child(extra));
  }
  danger(t, id, text, confirmText, onConfirm) {
    const armed = this.confirm === id;
    return div().id(id).px(8).h(24).flex().items_center().rounded(5).border_1().text_size(12).cursor_pointer()
      .border_color(t.blocked).text_color(armed ? t.background : t.blocked).when(armed, (el) => el.bg(t.blocked))
      .on_click((_e, cx) => this.twice(cx, id, () => onConfirm(cx))).child(armed ? confirmText : text);
  }
  primary(t, id, text, onClick, tip) { return this.o.button(t, id, text, onClick, tip); }

  groupSection(t, body, g) {
    const s = this.o.status;
    body.child(this.heading(t, `Group #${g.name}`));
    body.child(this.label(t, "Lead (gets your messages, hands work on)"));
    body.child(this.chips(t, "m-lead", g.members, g.lead,
      (cx, v) => this.run(cx, 'bots set-group "$1" --lead "$2"', [g.name, v], `#${g.name}: lead @${v}`)));
    body.child(this.label(t, "Members (click the name to edit the bot)"));
    for (const b of s.bots) {
      const on = g.members.includes(b.name);
      const toggle = (cx) => {
        const next = on ? g.members.filter((x) => x !== b.name) : [...g.members, b.name];
        if (!next.length) return;
        this.run(cx, 'bots set-group "$1" --members "$2"', [g.name, next.join(",")], `#${g.name}: members`);
      };
      body.child(h_flex().gap(4).items_center()
        .child(div().flex_1().min_w(0).child(this.check(t, `m-mem-${b.name}`, `@${b.name}`, on, toggle)))
        .child(div().text_size(11).text_color(t.dim).child(`${b.agent} · ${b.role}`))
        .child(this.chip(t, `m-edit-${b.name}`, "edit", this.bot === b.name, (cx) => { this.loadBot(cx, b.name); cx.notify(); })));
    }
    body.child(this.label(t, "Limits: max hops per reply chain, bot messages per day"));
    body.child(h_flex().gap(6).items_center()
      .child(this.field(t, this.hops, 56)).child(this.field(t, this.daily, 72)).child(div().flex_1())
      .child(this.primary(t, "m-limits", "Save", (cx) => this.run(cx, 'bots set-group "$1" --max-hops "$2" --daily "$3"',
        [g.name, this.hops.value().trim(), this.daily.value().trim()], `#${g.name}: limits`))));
    body.child(h_flex().mt(6).child(this.danger(t, `m-rmg-${g.name}`, "Remove group", "Again: remove and stop its bots",
      (cx) => this.run(cx, 'bots rm-group "$1"', [g.name], `#${g.name} removed`))));
  }

  botSection(t, body, b, g) {
    const s = this.o.status;
    body.child(this.heading(t, `Bot @${b.name}`));
    const st = b.terminal?.state === "live" ? (b.terminal.status ?? "running") : "down";
    body.child(div().text_size(11).text_color(t.dim).child(`${st}${b.paused ? " · paused" : ""} · in ${b.groups.map((x) => "#" + x).join(" ") || "no group"}`));
    body.child(this.label(t, "Agent (a change starts a new session)"));
    body.child(this.chips(t, "m-agent", AGENTS, b.agent,
      (cx, v) => this.run(cx, 'bots set-bot "$1" --agent "$2"', [b.name, v], `@${b.name}: agent`)));
    body.child(this.label(t, "Permissions"));
    body.child(this.chips(t, "m-perm", PERMS, b.permissions,
      (cx, v) => this.run(cx, 'bots set-bot "$1" --permissions "$2"', [b.name, v], `@${b.name}: permissions`), PERM_TIP));
    body.child(this.label(t, "Workdir"));
    body.child(h_flex().gap(6).items_center().child(this.field(t, this.workdir))
      .child(this.primary(t, "m-wd", "Save", (cx) => this.run(cx, 'bots set-bot "$1" --workdir "$2"',
        [b.name, this.workdir.value().trim()], `@${b.name}: workdir`))));
    body.child(this.label(t, "Role: start from a template (replaces the text)"));
    body.child(this.chips(t, "m-tpl", s.roles ?? [], null, (cx, v) => this.twice(cx, `m-tpl-${v}`, () =>
      this.run(cx, 'bots role "$1" --template "$2"', [b.name, v], `@${b.name}: role from ${v}`, (cx) => this.loadBot(cx, b.name)))));
    if (this.confirm?.startsWith("m-tpl-")) body.child(div().text_size(11).text_color(t.blocked).child(`Click ${this.confirm.slice(6)} again to replace the role text.`));
    body.child(this.label(t, "Role text (the bot's AGENTS.md adds how to talk to the group)"));
    body.child(div().rounded(5).border_1().border_color(t.input ?? t.border).bg(t.background).p(6)
      .child(Textarea.new(this.role).w_full().text_size(12).text_color(t.foreground)));
    body.child(h_flex().gap(6).mt(4).items_center()
      .child(this.primary(t, "m-role", "Save role", (cx) => {
        const text = this.role.value();
        if (!text.trim()) return;
        this.run(cx, 'bots role "$1" --set -- "$2"', [b.name, text], `@${b.name}: role`);
      }, "Takes effect after a restart"))
      .child(this.primary(t, "m-restart", "Restart", (cx) => this.run(cx, 'bots restart "$1"', [b.name], `@${b.name} restarted`),
        "Applies role and settings; a message it was working on is delivered again"))
      .child(div().flex_1())
      .child(this.danger(t, `m-rmb-${b.name}`, "Remove", "Again to remove",
        (cx) => this.run(cx, 'bots rm-bot "$1"', [b.name], `@${b.name} removed`))));
    if (g && g.lead === b.name) body.child(div().text_size(11).text_color(t.dim).child("The lead can't be removed; pick another lead first."));
  }

  newBotSection(t, body, g) {
    const s = this.o.status;
    body.child(this.heading(t, "New bot"));
    body.child(this.field(t, this.newName));
    body.child(this.label(t, "Agent"));
    body.child(this.chips(t, "m-nagent", AGENTS, this.newAgent, (cx, v) => { this.newAgent = v; cx.notify(); }));
    body.child(this.label(t, "Role template (edit the text after it's created)"));
    body.child(this.chips(t, "m-nrole", s.roles ?? [], this.newRole, (cx, v) => { this.newRole = v; cx.notify(); }));
    body.child(this.label(t, "Permissions"));
    body.child(this.chips(t, "m-nperm", PERMS, this.newPerm, (cx, v) => { this.newPerm = v; cx.notify(); }, PERM_TIP));
    body.child(this.label(t, "Workdir"));
    body.child(this.field(t, this.newWorkdir));
    if (g) body.child(this.check(t, "m-ningroup", `Add to #${g.name} and start`, this.newInGroup, (cx) => { this.newInGroup = !this.newInGroup; cx.notify(); }));
    body.child(h_flex().mt(4).child(this.primary(t, "m-newbot", "Create bot", (cx) => {
      const name = this.newName.value().trim().toLowerCase();
      const wd = this.newWorkdir.value().trim();
      if (!name || !wd) return;
      const join = g && this.newInGroup;
      const script = 'bots new-bot "$1" --agent "$2" --role "$3" --permissions "$4" --workdir "$5"' +
        (join ? ' && bots set-group "$6" --members "$7" && bots start "$1"' : "");
      const args = [name, this.newAgent, this.newRole, this.newPerm, wd];
      if (join) args.push(g.name, [...g.members, name].join(","));
      this.run(cx, script, args, `@${name}`, (cx) => { this.newName.set_value(""); this.loadBot(cx, name); });
    })));
  }

  newGroupSection(t, body) {
    const s = this.o.status;
    body.child(this.heading(t, "New group"));
    body.child(this.field(t, this.groupName));
    body.child(this.label(t, "Members (the first one you pick is the lead)"));
    const picked = [...this.groupMembers];
    for (const b of s.bots) {
      const on = this.groupMembers.has(b.name);
      body.child(this.check(t, `m-ng-${b.name}`, `@${b.name}${picked[0] === b.name ? "  (lead)" : ""}`, on, (cx) => {
        if (on) this.groupMembers.delete(b.name); else this.groupMembers.add(b.name);
        cx.notify();
      }));
    }
    body.child(h_flex().mt(4).child(this.primary(t, "m-newgroup", "Create group", (cx) => {
      const name = this.groupName.value().trim().toLowerCase();
      if (!name || !picked.length) return;
      this.run(cx, 'g="$1"; shift; bots new-group "$g" "$@"', [name, ...picked], `#${name}`, (cx) => {
        this.groupName.set_value(""); this.groupMembers.clear(); this.o.sel = name; this.o.chat = []; this.o.lastChatId = null;
      });
    })));
  }
}
