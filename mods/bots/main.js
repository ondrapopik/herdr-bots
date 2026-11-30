// Bots: groups of persistent agent bots (herdr-bots) as a tab.
//
// The bots, their router and their data live on a host machine: shared "bots.host", else the
// "host" in this mod's config.json (written by install.sh, not in git; "" = this machine).
// This mod only shows them: it runs the `bots` CLI there through `exec(..., { on })`.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextView, ScrollHandle, h_resizable, resizable_panel } from "gpui-base";
import { exec, theme, run, notify, checking, shared, spaces, readTextFile, appHome } from "herdr";
import { Manager } from "./manage.js";

const POLL_MS = 3000;
const CHAT_LINES = 120;

const hhmm = (iso) => (iso ? iso.slice(11, 16) : "");
function lastJson(stdout) {
  const lines = stdout.trim().split("\n").reverse();
  for (const l of lines) { const s = l.trim(); if (s.startsWith("{") || s.startsWith("[")) return JSON.parse(s); }
  throw new Error(stdout.trim().slice(0, 200) || "no output");
}

export default class Bots extends View {
  init(_props, cx) {
    this.status = null;
    this.chat = [];
    this.sel = null;
    this.error = null;
    this.busy = false;
    this.sending = false;
    this.lastChatId = null;
    this.input = InputState.new({ placeholder: "Message to the lead… (Enter sends)" });
    this.input.on("submit", (_e, cx) => this.send(cx));
    this.scroll = ScrollHandle.new();
    this.manage = false;
    this.mgr = new Manager(this);
    try { this.seen = JSON.parse(localStorage.getItem("seenHuman") || "{}"); } catch { this.seen = {}; }
    this.configHost = null;
    if (checking()) return;
    cx.spawn(async (cx) => {
      try { this.configHost = JSON.parse(await readTextFile(`${appHome()}/mods/bots/config.json`) || "{}").host ?? null; }
      catch (e) { this.error = `config.json: ${e.message ?? e}`; }
      this.refresh(cx);
      cx.timer.every(POLL_MS, (cx) => this.refresh(cx));
    });
  }

  host() { return shared("bots.host") ?? this.configHost; }
  hostLabel() { return this.host() || "this machine"; }
  // Ids of things on the host: remote ones carry a "<host>/" prefix in this app.
  hostId(x) { return this.host() ? `${this.host()}/${x}` : x; }

  // bash -lc: the agents and node are on the login PATH there. Arguments stay arguments ($1, $2…).
  sh(script, args = [], timeout = 20000) {
    return exec("bash", ["-lc", script, "bots", ...args], { on: this.host() || null, timeout });
  }

  refresh(cx) {
    if (this.busy) return;
    if (this.host() == null) { this.error = "No host: run ./install.sh <host>, or set shared \"bots.host\"."; cx.notify(); return; }
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        const r = await this.sh("bots status --json");
        if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `exit ${r.code}`);
        this.status = lastJson(r.stdout);
        this.error = null;
        const gs = this.status.groups;
        if (!gs.some((g) => g.name === this.sel)) this.sel = gs[0]?.name ?? null;
        this.notifyHuman(gs);
        this.nameSpaces(gs);
        this.mgr.sync(cx);
        if (this.sel) {
          const c = await this.sh('bots log "$1" -n "$2" --json', [this.sel, String(CHAT_LINES)]);
          if (c.code === 0) {
            this.chat = lastJson(c.stdout);
            const last = this.chat[this.chat.length - 1]?.id ?? null;
            if (last !== this.lastChatId) { this.lastChatId = last; this.scroll.scroll_to_item(Math.max(0, this.chat.length - 1)); }
          }
        }
      } catch (e) {
        this.error = `${this.hostLabel()}: ${e.message ?? e}`;
      }
      this.busy = false;
      cx.notify();
    });
  }

  notifyHuman(groups) {
    let changed = false;
    for (const g of groups) {
      const h = g.lastHuman;
      if (!h || this.seen[g.name] === h.id) continue;
      if (this.seen[g.name] !== undefined) {
        notify({ title: `#${g.name}: @${h.from}`, body: h.text, level: h.from === "system" ? "warning" : "info", timeout: 15000 });
      }
      this.seen[g.name] = h.id;
      changed = true;
    }
    if (changed) { try { localStorage.setItem("seenHuman", JSON.stringify(this.seen)); } catch {} }
  }

  // Bot terminals carry herdr.space=bots / herdr.tab=bots-<group>; Herdr would name them after a
  // folder ("lead"), so give the space and the group tabs their names.
  nameSpaces(groups) {
    const sp = spaces().find((x) => x.id === this.hostId("bots"));
    if (!sp) return;
    if (sp.name !== "bots") run("space.rename", { id: sp.id, name: "bots" });
    for (const g of groups) {
      const tab = sp.tabs.find((x) => x.id === this.hostId(`bots-${g.name}`));
      if (tab && tab.name !== `#${g.name}`) run("tab.rename", { id: tab.id, name: `#${g.name}` });
    }
  }

  send(cx) {
    const text = this.input.value().trim();
    if (!text || !this.sel || this.sending) return;
    this.sending = true;
    cx.spawn(async (cx) => {
      const r = await this.sh('bots say "$1" --from human -- "$2"', [this.sel, text]).catch((e) => ({ code: 1, stderr: String(e) }));
      this.sending = false;
      if (r.code === 0) { this.input.set_value(""); this.refresh(cx); }
      else notify({ title: "Not sent", body: (r.stderr || r.stdout || "").trim(), level: "error" });
      cx.notify();
    });
  }

  // Runs a bots command on the host and shows its answer; `after` runs when it succeeded.
  act(cx, script, args, label, after) {
    cx.spawn(async (cx) => {
      const r = await this.sh(script, args, 60000).catch((e) => ({ code: 1, stderr: String(e) }));
      notify({ title: label, body: (r.code === 0 ? r.stdout : r.stderr || r.stdout).trim().slice(0, 400), level: r.code === 0 ? "success" : "error" });
      if (r.code === 0 && after) after(cx);
      this.refresh(cx);
      cx.notify();
    });
  }

  peek(b) {
    if (b.terminal?.address) run("terminal.peek", { terminal: this.hostId(b.terminal.address) });
  }

  // ---------- render ----------
  render(cx) {
    const t = theme();
    return h_flex().id("bots-root").size_full().bg(t.surface ?? t.background).text_size(13).text_color(t.foreground)
      .child(this.sidebar(t))
      // With Manage open, chat and Manage share a draggable divider; Herdr keeps the width
      // under the group's id. Closed, the chat takes the whole width.
      .child(this.manage && this.status
        ? h_resizable("bots-chat-manage").flex_1().min_w(0).h_full()
          .child(resizable_panel().child(this.chatView(t)))
          .child(resizable_panel().size(400).size_range(280, 1600).child(this.mgr.render(t)))
        : this.chatView(t));
  }

  button(t, id, label, onClick, tip) {
    return div().id(id).flex_none().px(8).h(22).flex().items_center().rounded(5).border_1().border_color(t.border)
      .text_size(12).cursor_pointer().hover((s) => s.bg(t.hover ?? t.raised))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .on_click((_e, cx) => onClick(cx)).child(label);
  }

  dotColor(t, b) {
    if (b.paused) return t.dim;
    const term = b.terminal;
    if (!term || term.state !== "live") return t.border;
    return { working: t.working, blocked: t.blocked, done: t.done, idle: t.idle }[term.status] ?? t.unknown ?? t.muted;
  }

  sidebar(t) {
    const s = this.status;
    const col = v_flex().w(250).flex_none().h_full().min_h(0).border_r(1).border_color(t.border).bg(t.chrome ?? t.surface)
      .child(h_flex().h(40).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Bots"))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(this.hostLabel()))
        .child(this.button(t, "bots-manage", "⚙", (cx) => { this.manage = !this.manage; cx.notify(); }, "Manage groups and bots: roles, members, lead, limits"))
        .child(this.button(t, "bots-start", "▶ Start", (cx) => this.act(cx, "bots start", [], "bots start"), "Start the router and every bot that is down")));
    if (this.error) col.child(div().p(12).text_size(12).text_color(t.blocked).child(this.error));
    if (!s) return col.child(div().p(12).text_color(t.dim).child(this.error ? "" : "Loading…"));

    col.child(h_flex().px(12).py(6).gap(6).items_center().text_size(11).text_color(t.dim)
      .child(div().size(6).rounded(3).bg(s.router?.state === "live" ? t.idle : t.blocked))
      .child(s.router ? `router ${s.router.address}` : "router not running"));

    const list = v_flex().id("bots-groups").flex_1().min_h(0).overflow_y_scrollbar().pb(8);
    if (!s.groups.length) list.child(div().p(12).text_size(12).text_color(t.dim).child("No groups yet. On the host: bots new-bot …, bots new-group …"));
    const byName = Object.fromEntries(s.bots.map((b) => [b.name, b]));
    for (const g of s.groups) {
      const selected = g.name === this.sel;
      list.child(h_flex().id(`g-${g.name}`).mx(6).mt(6).px(8).h(28).gap(6).items_center().rounded(6).cursor_pointer()
        .when(selected, (el) => el.bg((t.selected ?? t.raised))).hover((x) => x.bg(t.hover ?? t.raised))
        .on_click((_e, cx) => { this.sel = g.name; this.chat = []; this.lastChatId = null; this.refresh(cx); cx.notify(); })
        .child(div().font_semibold().child(`#${g.name}`))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(`${g.today}/${g.dailyMessages} today`))
        .child(this.button(t, `gp-${g.name}`, g.paused ? "▶" : "⏸",
          (cx) => this.act(cx, `bots ${g.paused ? "resume" : "pause"} "$1"`, [g.name], `#${g.name}`),
          g.paused ? "Resume the group" : "Pause the group: nothing is delivered")));
      for (const m of g.members) {
        const b = byName[m];
        if (!b) continue;
        const st = b.paused ? "paused" : b.terminal?.state === "live" ? (b.terminal.status ?? "running") : "down";
        list.child(h_flex().id(`b-${g.name}-${m}`).mx(6).pl(22).pr(8).h(24).gap(8).items_center().rounded(6)
          .cursor_pointer().hover((x) => x.bg(t.hover ?? t.raised))
          .tooltip(this.manage ? "Edit in Manage" : b.terminal ? `Peek at ${b.terminal.address}` : "Not running")
          .on_click((_e, cx) => { if (this.manage) { this.mgr.loadBot(cx, b.name); cx.notify(); } else this.peek(b); })
          .child(div().size(8).flex_none().rounded(4).bg(this.dotColor(t, b)))
          .child(div().child(`@${m}`).when(m === g.lead, (el) => el.font_semibold()))
          .child(div().text_size(11).text_color(t.dim).child(b.agent))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(st === "blocked" ? t.blocked : t.dim)
            .child(b.queued ? `${st} · ${b.queued} queued` : st)));
      }
    }
    return col.child(list);
  }

  chatView(t) {
    const g = this.status?.groups.find((x) => x.name === this.sel);
    const view = v_flex().flex_1().min_w(0).h_full().min_h(0);
    if (!g) return view.child(div().p(16).text_color(t.dim).child(this.status ? "Pick a group." : ""));
    view.child(h_flex().h(40).flex_none().px(16).gap(10).items_center().border_b(1).border_color(t.border)
      .child(div().font_semibold().child(`#${g.name}`))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim)
        .child(`lead @${g.lead} · ${g.members.map((m) => "@" + m).join(" ")} · max hops ${g.maxHops}${g.paused ? " · paused" : ""}`)));

    const msgs = v_flex().id("bots-chat").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).px(16).py(10).gap(10);
    if (!this.chat.length) msgs.child(div().text_color(t.dim).child("No messages yet. Write to the lead below."));
    for (const m of this.chat) {
      const sys = m.from === "system", human = m.from === "human";
      const who = div().font_semibold().text_color(sys ? t.dim : human ? t.accent : t.foreground).child(sys ? "system" : `@${m.from}`);
      msgs.child(v_flex().gap(2).when(sys, (el) => el.opacity(0.75))
        .child(h_flex().gap(6).items_center().text_size(12)
          .child(who)
          .child(div().text_color(t.dim).child(m.to?.length ? `→ ${m.to.map((x) => "@" + x).join(" ")}` : ""))
          .child(div().flex_1())
          .child(div().text_size(11).text_color(t.dim).child(`${m.id} · hop ${m.hop ?? 0} · ${hhmm(m.ts)}`)))
        .child(TextView.markdown(`bots-msg-${g.name}-${m.id}`, m.text).selectable(true)));
    }
    view.child(msgs);

    view.child(h_flex().flex_none().gap(8).p(10).items_center().border_t(1).border_color(t.border)
      .child(div().flex_1().min_w(0).child(Input.new(this.input).h(30).px(8).rounded(6).border_1()
        .border_color(t.input ?? t.border).bg(t.background).text_size(13).text_color(t.foreground)))
      .child(this.button(t, "bots-send", this.sending ? "…" : "Send", (cx) => this.send(cx))));
    return view;
  }
}
