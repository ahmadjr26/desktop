/* Folio Quiet Performance HUD.
 * A whisper-quiet status pill in the sidebar footer (RAM + subtle profile dot).
 * Clicking opens a clean, restrained popover for 1-click Hardware Profile switching (Feather / Balanced / Studio / Focus),
 * live Video HW telemetry, and instant memory controls. No neon, no bloat, tabular numbers only. */
(() => {
  const HTML = "http://www.w3.org/1999/xhtml";
  const el = (tag, cls, text) => {
    const n = document.createElementNS(HTML, tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const fmtMB = (bytes) => bytes >= 1024 ** 3 ? (bytes / 1024 ** 3).toFixed(1) + " GB" : Math.round(bytes / 1024 ** 2) + " MB";

  const PROFILE_LABELS = [
    ["feather", "Feather", "Old PCs"],
    ["balanced", "Balanced", "Adaptive"],
    ["studio", "Studio", "Rich"],
    ["focus", "Focus", "Gaming"],
  ];

  const FolioPerfHUD = {
    _pill: null,
    _pop: null,
    _timer: 0,
    _bytes: 0,

    mount() {
      const bottom = document.getElementById("folio-sidebar-bottom");
      if (!bottom || this._pill) return;
      const pill = el("button", "folio-perf-pill");
      pill.id = "folio-perf-pill";
      pill.type = "button";
      pill.setAttribute("aria-label", "Performance & hardware profile");
      pill.setAttribute("aria-expanded", "false");
      pill.setAttribute("tooltiptext", "Performance & hardware profile");
      const dot = el("span", "folio-perf-dot");
      const val = el("span", "folio-perf-val", "—");
      pill.append(dot, val);
      pill.addEventListener("click", (e) => {
        e.stopPropagation();
        this.toggle(pill);
      });
      // Insert quietly before the history icon.
      const hist = document.getElementById("folio-side-history");
      if (hist) bottom.insertBefore(pill, hist);
      else bottom.append(pill);
      this._pill = pill;
      this._val = val;
      this.refresh();
      this._timer = setInterval(() => {
        if (!document.hidden && !document.documentElement.hasAttribute("folio-sidebar-hidden")) {
          this.refresh();
        }
      }, 4000);
      Services.obs.addObserver(this._onProfile, "folio-profile-changed");
      window.addEventListener("unload", () => {
        clearInterval(this._timer);
        try { Services.obs.removeObserver(this._onProfile, "folio-profile-changed"); } catch (e) {}
      }, { once: true });
    },

    _onProfile: () => FolioPerfHUD.refresh(),

    async refresh() {
      if (!this._pill) return;
      const P = window.FolioProfiles;
      const profId = P?.resolved?.() || "balanced";
      this._pill.dataset.profile = profId;
      try {
        if (window.FolioTabs?.totalBytes) {
          this._bytes = await window.FolioTabs.totalBytes();
          this._val.textContent = fmtMB(this._bytes);
        }
      } catch (e) {}
      if (this._pop && !this._pop.hidden) this.renderPop();
    },

    ensurePop() {
      if (this._pop) return this._pop;
      const pop = el("div", "folio-perf-pop");
      pop.id = "folio-perf-pop";
      pop.hidden = true;
      pop.setAttribute("role", "dialog");
      pop.setAttribute("aria-label", "Performance controls");
      document.documentElement.append(pop);
      window.addEventListener("pointerdown", (e) => {
        if (!pop.hidden && !pop.contains(e.target) && e.target !== this._pill && !this._pill?.contains(e.target)) {
          this.close();
        }
      }, true);
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !pop.hidden) this.close();
      }, true);
      return (this._pop = pop);
    },

    toggle(anchor) {
      const pop = this.ensurePop();
      if (!pop.hidden) { this.close(); return; }
      this.renderPop();
      const r = anchor.getBoundingClientRect();
      pop.style.left = Math.max(10, Math.min(window.innerWidth - 294, r.left)) + "px";
      pop.style.bottom = Math.max(10, window.innerHeight - r.top + 8) + "px";
      pop.hidden = false;
      anchor.setAttribute("aria-expanded", "true");
    },

    close() {
      if (this._pop) this._pop.hidden = true;
      this._pill?.setAttribute("aria-expanded", "false");
    },

    renderPop() {
      const pop = this._pop;
      if (!pop) return;
      const P = window.FolioProfiles;
      const T = window.FolioTabs;
      const M = window.FolioMedia;
      const activeId = P?.resolved?.() || "balanced";
      const tabs = gBrowser?.tabs || [];
      const sleeping = T ? tabs.filter(t => T.isHibernated(t)).length : 0;
      const awake = Math.max(0, tabs.length - sleeping);
      const vid = M?.currentStats?.();

      const head = el("div", "fpp-head");
      const hw = P?.detectHardware?.();
      head.append(
        el("span", "fpp-title", "Performance"),
        el("span", "fpp-meta", hw ? `${Math.round(hw.memGB)} GB · ${hw.cores}T` : "")
      );

      const metrics = el("div", "fpp-metrics");
      const metric = (label, value, sub) => {
        const m = el("div", "fpp-metric");
        m.append(el("span", "fpp-m-val", value), el("span", "fpp-m-lab", label));
        if (sub) m.title = sub;
        return m;
      };
      metrics.append(
        metric("Memory", this._bytes ? fmtMB(this._bytes) : "—"),
        metric("Awake", String(awake)),
        metric("Sleeping", String(sleeping)),
      );

      const profs = el("div", "fpp-profs");
      for (const [id, name, sub] of PROFILE_LABELS) {
        const b = el("button", "fpp-prof");
        b.type = "button";
        b.dataset.id = id;
        b.setAttribute("aria-pressed", String(activeId === id));
        b.append(el("span", "fpp-prof-name", name), el("span", "fpp-prof-sub", sub));
        b.addEventListener("click", () => {
          P?.apply?.(id, { toast: true });
          this.renderPop();
        });
        profs.append(b);
      }

      const nodes = [head, metrics, profs];

      if (vid && vid.height) {
        const vrow = el("div", "fpp-video");
        const badge = vid.hw ? "HW" : "SW";
        vrow.append(
          el("span", "fpp-v-badge" + (vid.hw ? " hw" : ""), badge),
          el("span", "fpp-v-text", `${vid.codec} · ${vid.height}p · ${vid.dropped} dropped`),
        );
        nodes.push(vrow);
      }

      const acts = el("div", "fpp-acts");
      const actBtn = (label, fn) => {
        const b = el("button", "fpp-act", label);
        b.type = "button";
        b.addEventListener("click", () => { fn(); this.refresh(); });
        return b;
      };
      acts.append(
        actBtn("Sleep idle tabs", () => {
          const n = P?.sleepIdleTabs?.() || 0;
          window.FolioToast?.show(n ? `Put ${n} idle tab${n > 1 ? "s" : ""} to sleep.` : "All idle tabs are already asleep.");
        }),
        actBtn("Trim RAM", () => {
          P?.trimMemory?.();
          window.FolioToast?.show("Memory trim requested.");
        }),
      );
      const foot = el("div", "fpp-foot");
      const hubBtn = el("button", "fpp-link", "Command Hub (Ctrl+K)");
      hubBtn.type = "button";
      hubBtn.addEventListener("click", () => { this.close(); window.FolioCommandHub?.open?.(); });
      const setBtn = el("button", "fpp-link", "Settings");
      setBtn.type = "button";
      setBtn.addEventListener("click", () => { this.close(); openTrustedLinkIn("about:folio#perf", "tab"); });
      foot.append(hubBtn, setBtn);

      nodes.push(acts, foot);
      pop.replaceChildren(...nodes);
    },
  };

  window.FolioPerfHUD = FolioPerfHUD;
  const start = () => setTimeout(() => FolioPerfHUD.mount(), 400);
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
})();
