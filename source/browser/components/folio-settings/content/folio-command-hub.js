/* Folio Command Hub (Ctrl+K).
 * A restrained, keyboard-first command palette: instant search across open tabs, spaces, hardware profiles,
 * performance actions, video mode, settings panes, and a zero-network local math evaluator. */
(() => {
  const HTML = "http://www.w3.org/1999/xhtml";
  const el = (tag, cls, text) => {
    const n = document.createElementNS(HTML, tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  // Safe local arithmetic evaluator (digits, operators, parens, spaces, decimals only — never uses arbitrary JS eval).
  function evalMath(raw) {
    const s = String(raw || "").trim();
    if (!/^[0-9+\-*/().%\s^]+$/.test(s) || !/\d/.test(s) || !/[+\-*/%^]/.test(s)) return null;
    try {
      const expr = s.replace(/\^/g, "**").replace(/(\d+(?:\.\d+)?)%/g, "($1/100)");
      // Extra guard after normalization.
      if (!/^[0-9+\-*/().\s]+$/.test(expr)) return null;
      const val = Function(`"use strict"; return (${expr});`)();
      if (typeof val !== "number" || !Number.isFinite(val)) return null;
      return Number.isInteger(val) ? String(val) : String(Math.round(val * 1e6) / 1e6);
    } catch (e) {
      return null;
    }
  }

  function scoreMatch(query, text) {
    if (!query) return 1;
    const q = query.toLowerCase();
    const t = String(text || "").toLowerCase();
    if (t === q) return 100;
    if (t.startsWith(q)) return 60;
    const idx = t.indexOf(q);
    if (idx >= 0) return Math.max(10, 45 - idx);
    // Simple ordered subsequence check.
    let qi = 0;
    for (let i = 0; i < t.length && qi < q.length; i++) if (t[i] === q[qi]) qi++;
    return qi === q.length ? 8 : 0;
  }

  const FolioCommandHub = {
    _overlay: null,
    _input: null,
    _list: null,
    _items: [],
    _idx: 0,

    ensure() {
      if (this._overlay) return this._overlay;
      const ov = el("div", "fch-overlay");
      ov.id = "folio-command-hub";
      ov.hidden = true;
      ov.setAttribute("role", "dialog");
      ov.setAttribute("aria-modal", "true");
      ov.setAttribute("aria-label", "Command Hub");

      const panel = el("div", "fch-panel");
      const top = el("div", "fch-top");
      const input = el("input", "fch-input");
      input.type = "text";
      input.placeholder = "Jump to tab, space, profile, action, or math…";
      input.autocomplete = "off";
      input.spellcheck = false;
      const hint = el("span", "fch-esc", "Esc");
      top.append(input, hint);

      const list = el("div", "fch-list");
      list.setAttribute("role", "listbox");

      const foot = el("div", "fch-foot");
      foot.append(
        el("span", "", "↑↓ navigate"),
        el("span", "", "↵ run"),
        el("span", "", "Ctrl+K toggle"),
      );

      panel.append(top, list, foot);
      ov.append(panel);
      document.documentElement.append(ov);

      ov.addEventListener("pointerdown", (e) => { if (e.target === ov) this.close(); });
      input.addEventListener("input", () => this.render(input.value));
      input.addEventListener("keydown", (e) => this.onKey(e));

      this._overlay = ov;
      this._input = input;
      this._list = list;
      return ov;
    },

    buildItems(query) {
      const items = [];
      const q = String(query || "").trim();

      // 1. Instant local calculator (0 network, 0 tokens).
      const math = evalMath(q);
      if (math !== null) {
        items.push({
          group: "Calculator",
          title: `= ${math}`,
          sub: `Copy result of ${q}`,
          badge: "Math",
          score: 200,
          run: () => {
            Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(math);
            window.FolioToast?.show(`Copied ${math}`);
          },
        });
      }

      // 2. Profiles & Performance Actions
      const P = window.FolioProfiles;
      const curProf = P?.resolved?.() || "";
      const addAction = (group, title, sub, badge, run) => {
        const sc = scoreMatch(q, `${title} ${sub} ${badge}`);
        if (sc > 0) items.push({ group, title, sub, badge, score: sc + (q ? 0 : 2), run });
      };

      addAction("Profiles", "Switch to Feather mode", "Old laptops · H.264 HW video · lowest RAM", curProf === "feather" ? "Active" : "Preset", () => P?.apply("feather", { toast: true }));
      addAction("Profiles", "Switch to Balanced mode", "Daily adaptive · pre-baked blur · auto-HW video", curProf === "balanced" ? "Active" : "Preset", () => P?.apply("balanced", { toast: true }));
      addAction("Profiles", "Switch to Studio mode", "Modern PCs · layered glass · 4K60 HW", curProf === "studio" ? "Active" : "Preset", () => P?.apply("studio", { toast: true }));
      addAction("Profiles", curProf === "focus" ? "Exit Focus mode" : "Enter Focus / Gaming mode", "Sleep other spaces · pause blur · EcoQoS", "Boost", () => P?.toggleFocus());

      addAction("Performance", "Sleep idle tabs now", "Release memory from unused background tabs", "RAM", () => {
        const n = P?.sleepIdleTabs?.() || 0;
        window.FolioToast?.show(n ? `Put ${n} tab${n > 1 ? "s" : ""} to sleep.` : "No idle tabs to sleep.");
      });
      addAction("Performance", "Trim memory now", "Compact JS heaps & drop unused caches", "GC", () => {
        P?.trimMemory?.();
        window.FolioToast?.show("Memory trimmed.");
      });
      addAction("Video", "Force H.264 HW on YouTube", "Smooth 1080p60/1440p on older laptops", "Codec", () => {
        Services.prefs.setStringPref("folio.video.smartCodec", "h264");
        window.FolioToast?.show("YouTube codec set to H.264 HW.");
      });
      addAction("Video", "Auto HW video codec detection", "Pick AV1/VP9/H.264 based on GPU silicon", "Codec", () => {
        Services.prefs.setStringPref("folio.video.smartCodec", "auto");
        window.FolioToast?.show("Video codec set to Auto HW.");
      });

      // 3. Quick Utility & Settings
      addAction("Actions", "Copy current URL", "Plain link to clipboard", "URL", () => window.FolioActions?.copyURL(false));
      addAction("Actions", "Copy URL as Markdown", "[Title](url) format", "MD", () => window.FolioActions?.copyURL(true));
      addAction("Actions", "Close unpinned tabs", "Clear active space with Undo", "Tabs", () => window.FolioActions?.closeUnpinned());
      addAction("Settings", "Open Performance settings", "Hardware presets, video engine & limiters", "Prefs", () => openTrustedLinkIn("about:folio#perf", "tab"));
      addAction("Settings", "Open AI & Agents settings", "Low-token agents & schedules", "AI", () => openTrustedLinkIn("about:folio#ai", "tab"));
      addAction("Settings", "Open Look and Feel", "Theme, wallpaper glass & layout", "UI", () => openTrustedLinkIn("about:folio#looks", "tab"));

      // 4. Spaces
      const S = window.FolioSidebar;
      try {
        for (const sp of S?.spaces?.() || []) {
          const sc = scoreMatch(q, `space ${sp.name}`);
          if (sc > 0) {
            items.push({
              group: "Spaces",
              title: sp.name,
              sub: sp.id === S.currentSpaceId?.() ? "Current space" : "Switch space",
              badge: "Space",
              score: sc + (q ? 5 : 1),
              run: () => S.switchSpace(sp.id),
            });
          }
        }
      } catch (e) {}

      // 5. Open Tabs
      try {
        for (const tab of gBrowser?.tabs || []) {
          if (tab.folioPlaceholder || tab.closing) continue;
          const label = tab.label || "New Tab";
          let host = "";
          try { host = tab.linkedBrowser?.currentURI?.host || ""; } catch (e) {}
          const sc = scoreMatch(q, `${label} ${host}`);
          if (sc > 0) {
            const slept = window.FolioTabs?.isHibernated?.(tab);
            items.push({
              group: "Tabs",
              title: label,
              sub: host || "Tab",
              badge: slept ? "Sleeping" : (tab.selected ? "Current" : "Tab"),
              score: sc + (q ? 10 : 0),
              run: () => {
                try {
                  const sp = S?.tabSpace?.(tab);
                  if (sp && sp !== "*" && sp !== S.currentSpaceId?.()) S.switchSpace(sp);
                } catch (e) {}
                gBrowser.selectedTab = tab;
              },
            });
          }
        }
      } catch (e) {}

      items.sort((a, b) => b.score - a.score);
      return items.slice(0, q ? 14 : 10);
    },

    render(query) {
      this._items = this.buildItems(query);
      this._idx = 0;
      const nodes = [];
      let lastGroup = "";
      this._items.forEach((it, i) => {
        if (it.group !== lastGroup) {
          lastGroup = it.group;
          nodes.push(el("div", "fch-group", it.group));
        }
        const row = el("button", "fch-item" + (i === 0 ? " active" : ""));
        row.type = "button";
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", String(i === 0));
        const main = el("div", "fch-main");
        main.append(el("span", "fch-title", it.title), el("span", "fch-sub", it.sub || ""));
        row.append(main, el("span", "fch-badge", it.badge || ""));
        row.addEventListener("pointerenter", () => this.select(i));
        row.addEventListener("click", () => this.run(i));
        nodes.push(row);
      });
      if (!nodes.length) nodes.push(el("div", "fch-empty", "No matching commands or tabs."));
      this._list.replaceChildren(...nodes);
    },

    select(i) {
      const rows = this._list.querySelectorAll(".fch-item");
      if (!rows.length) return;
      this._idx = (i + rows.length) % rows.length;
      rows.forEach((r, idx) => {
        r.classList.toggle("active", idx === this._idx);
        r.setAttribute("aria-selected", String(idx === this._idx));
      });
      rows[this._idx]?.scrollIntoView({ block: "nearest" });
    },

    run(i = this._idx) {
      const it = this._items[i];
      if (!it) return;
      this.close();
      try { it.run(); } catch (e) { console.error("Folio Command Hub:", e); }
    },

    onKey(e) {
      if (e.key === "ArrowDown") { e.preventDefault(); this.select(this._idx + 1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); this.select(this._idx - 1); }
      else if (e.key === "Enter") { e.preventDefault(); this.run(this._idx); }
      else if (e.key === "Escape") { e.preventDefault(); this.close(); }
    },

    open() {
      const ov = this.ensure();
      ov.hidden = false;
      this._input.value = "";
      this.render("");
      requestAnimationFrame(() => this._input.focus());
    },

    close() {
      if (!this._overlay) return;
      this._overlay.hidden = true;
    },

    toggle() {
      if (this._overlay && !this._overlay.hidden) this.close();
      else this.open();
    },

    init() {
      window.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key?.toLowerCase() === "k") {
          e.preventDefault();
          e.stopPropagation();
          this.toggle();
        }
      }, true);
    },
  };

  window.FolioCommandHub = FolioCommandHub;
  FolioCommandHub.init();
})();
