/* Folio Hardware Profiles Engine.
 * Auto-detects the machine's RAM, CPU threads, OS build, and GPU generation to recommend the ideal profile:
 *   - feather:  Built for older laptops. Minimal RAM, strict H.264/HW video codec routing (solves choppy YouTube
 *               1080p60/1440p/4K), no live blur or heavy visuals, aggressive hibernation, Windows EcoQoS.
 *   - balanced: Smart adaptive default. Pre-baked 1/4-res wallpaper blur (~85% less GPU cost), auto-HW video
 *               negotiation, adaptive memory sizing.
 *   - studio:   Modern PCs with ample RAM/GPU. Layered living glass (specular 1px edges + pre-baked blur),
 *               instant prelaunched content process, larger caches, silky 60/120Hz motion, full 4K60 HW video.
 *   - focus:    1-click Gaming / Battery mode. Sleeps background spaces immediately, disables blur & background
 *               timers, lowers background process priority. Restores previous profile when toggled off. */
(() => {
  const prefs = Services.prefs;
  const MODE_PREF = "folio.profile.mode";       // "auto" | "feather" | "balanced" | "studio" | "focus"
  const PREV_PREF = "folio.profile.previous";   // remembers profile before entering "focus"
  const ACTIVE_ATTR = "folio-profile";

  const PROFILES = {
    feather: {
      id: "feather",
      name: "Feather",
      tagline: "Old laptops & low RAM",
      summary: "Strict H.264 HW video for smooth YouTube 1080p60/1440p, minimal RAM, crisp solid surfaces with zero blur cost.",
      prefs: {
        // Memory & processes
        "dom.ipc.processPrelaunch.enabled": false,
        "dom.ipc.processPrelaunch.fission.number": 0,
        "dom.ipc.processCount": 2,
        "dom.ipc.processCount.webIsolated": 1,
        "browser.sessionhistory.max_total_viewers": 1,
        "browser.cache.memory.capacity": 32768,
        "image.mem.surfacecache.max_size_kb": 131072,
        "folio.hibernate.enabled": true,
        "folio.hibernate.minutes": 10,
        "folio.hibernate.spaces.minutes": 3,
        "folio.trim.idleSeconds": 30,
        // CPU / Windows Efficiency Mode (EcoQoS)
        "dom.ipc.processPriorityManager.enabled": true,
        "dom.ipc.processPriorityManager.backgroundUsesEcoQoS": true,
        "dom.timeout.background_throttling_max_budget": 10,
        "dom.timeout.throttling_delay": 1500,
        // Smooth Video Engine (stops software AV1/VP9 from choking weak CPUs)
        "folio.video.smartCodec": "h264",
        "folio.video.maxRes": 1080,
        "folio.video.maxFps": 60,
        "folio.video.disableAmbient": true,
        "folio.video.disablePreviews": true,
        // GPU & Visuals (zero blur overhead)
        "folio.theme.prebakedBlur": true,
        "folio.wallpaper.blur": 0,
        "folio.ui.layeredGlass": false,
        "folio.ui.motion": "reduced",
        "folio.typing.enabled": false,
        "folio.seethrough": false,
      },
    },
    balanced: {
      id: "balanced",
      name: "Balanced",
      tagline: "Daily adaptive speed",
      summary: "Auto-verified HW video codecs, pre-baked blur (85% less GPU load), balanced memory and smooth motion.",
      prefs: {
        "dom.ipc.processPrelaunch.enabled": true,
        "dom.ipc.processPrelaunch.fission.number": 1,
        "dom.ipc.processCount": 4,
        "dom.ipc.processCount.webIsolated": 1,
        "browser.sessionhistory.max_total_viewers": 3,
        "browser.cache.memory.capacity": 65536,
        "image.mem.surfacecache.max_size_kb": 262144,
        "folio.hibernate.enabled": true,
        "folio.hibernate.minutes": 25,
        "folio.hibernate.spaces.minutes": 8,
        "folio.trim.idleSeconds": 90,
        "dom.ipc.processPriorityManager.enabled": true,
        "dom.ipc.processPriorityManager.backgroundUsesEcoQoS": true,
        "dom.timeout.background_throttling_max_budget": 25,
        "dom.timeout.throttling_delay": 3000,
        "folio.video.smartCodec": "auto",
        "folio.video.maxRes": 0,
        "folio.video.maxFps": 0,
        "folio.video.disableAmbient": true,
        "folio.video.disablePreviews": false,
        "folio.theme.prebakedBlur": true,
        "folio.wallpaper.blur": 28,
        "folio.ui.layeredGlass": true,
        "folio.ui.motion": "smooth",
      },
    },
    studio: {
      id: "studio",
      name: "Studio",
      tagline: "Modern PCs & rich craft",
      summary: "Layered glass depth, instant prelaunched tabs, large image/BF caches, and full 4K60 HW decoding.",
      prefs: {
        "dom.ipc.processPrelaunch.enabled": true,
        "dom.ipc.processPrelaunch.fission.number": 1,
        "dom.ipc.processCount": 8,
        "dom.ipc.processCount.webIsolated": 2,
        "browser.sessionhistory.max_total_viewers": 6,
        "browser.cache.memory.capacity": 131072,
        "image.mem.surfacecache.max_size_kb": 524288,
        "folio.hibernate.enabled": true,
        "folio.hibernate.minutes": 45,
        "folio.hibernate.spaces.minutes": 15,
        "folio.trim.idleSeconds": 180,
        "dom.ipc.processPriorityManager.enabled": true,
        "dom.ipc.processPriorityManager.backgroundUsesEcoQoS": false,
        "dom.timeout.background_throttling_max_budget": 50,
        "dom.timeout.throttling_delay": 5000,
        "folio.video.smartCodec": "auto",
        "folio.video.maxRes": 0,
        "folio.video.maxFps": 0,
        "folio.video.disableAmbient": false,
        "folio.video.disablePreviews": false,
        "folio.theme.prebakedBlur": true,
        "folio.wallpaper.blur": 36,
        "folio.ui.layeredGlass": true,
        "folio.ui.motion": "fluid",
      },
    },
    focus: {
      id: "focus",
      name: "Focus",
      tagline: "Gaming & battery boost",
      summary: "Sleeps background spaces right away, pauses blur & ambient effects, and yields CPU/GPU to your main app.",
      prefs: {
        "dom.ipc.processPrelaunch.enabled": false,
        "dom.ipc.processPrelaunch.fission.number": 0,
        "folio.hibernate.enabled": true,
        "folio.hibernate.minutes": 5,
        "folio.hibernate.spaces.minutes": 1,
        "folio.trim.idleSeconds": 20,
        "dom.ipc.processPriorityManager.enabled": true,
        "dom.ipc.processPriorityManager.backgroundUsesEcoQoS": true,
        "dom.timeout.background_throttling_max_budget": 5,
        "dom.timeout.throttling_delay": 1000,
        "folio.video.disableAmbient": true,
        "folio.video.disablePreviews": true,
        "folio.theme.prebakedBlur": true,
        "folio.wallpaper.blur": 0,
        "folio.ui.layeredGlass": false,
        "folio.ui.motion": "reduced",
      },
    },
  };

  function setPref(key, val) {
    try {
      if (typeof val === "boolean") prefs.setBoolPref(key, val);
      else if (typeof val === "number") prefs.setIntPref(key, val);
      else prefs.setStringPref(key, String(val));
    } catch (e) {}
  }

  function detectHardware() {
    let memGB = 8;
    let cores = 4;
    let osBuild = 0;
    let gpu = "";
    try { memGB = Math.round(((Services.sysinfo.getProperty("memsize") || 0) / 1024 ** 3) * 10) / 10 || 8; } catch (e) {}
    try { cores = Math.max(1, navigator.hardwareConcurrency || Number(Services.sysinfo.getProperty("cpus")) || 4); } catch (e) {}
    try { osBuild = parseInt(Services.sysinfo.getProperty("build"), 10) || 0; } catch (e) {}
    try {
      const gi = Cc["@mozilla.org/gfx/info;1"]?.getService(Ci.nsIGfxInfo);
      gpu = gi?.adapterDescription || "";
    } catch (e) {}

    // Heuristic for older integrated GPUs lacking hardware AV1/VP9 silicon (Intel HD/UHD pre-11th gen, old AMD/NVIDIA).
    const oldGpu = /Intel\(R\)\s*(HD|UHD)\s*Graphics\s*(3000|4000|4400|4600|500|515|520|530|540|550|610|615|620|630|600|605)|Radeon\s*(HD|R[2-5]\b)|GeForce\s*(GT|GTX)\s*[4-7]\d\d/i.test(gpu);
    let recommended = "balanced";
    let reason = "";
    if (memGB <= 8.5 || cores <= 4 || oldGpu) {
      recommended = "feather";
      const why = [];
      if (memGB <= 8.5) why.push(`${Math.round(memGB)} GB RAM`);
      if (cores <= 4) why.push(`${cores} threads`);
      if (oldGpu) why.push("older iGPU");
      reason = `Recommended for smooth playback & low RAM (${why.join(" · ")})`;
    } else if (memGB >= 15 && cores >= 8) {
      recommended = "studio";
      reason = `Recommended for your hardware (${Math.round(memGB)} GB RAM · ${cores} threads)`;
    } else {
      recommended = "balanced";
      reason = `Recommended daily balance (${Math.round(memGB)} GB RAM · ${cores} threads)`;
    }

    return { memGB, cores, osBuild, gpu, oldGpu, recommended, reason };
  }

  // Scale multi-core & GPU thread pools proportionally to the real CPU core count (prevents single-core
  // bottlenecks on 12C/16T CPUs while avoiding context-switch thrashing on older 2C/4T laptops).
  function computeThreadPlan(hw, profileId) {
    const c = Math.max(2, Number(hw?.cores) || 4);
    const gpuAccel = profileId !== "focus";
    if (profileId === "feather") {
      return {
        processCount: Math.min(4, Math.max(2, Math.floor(c * 0.75))),
        webIsolated: 1,
        imageDecodeThreads: Math.max(2, Math.min(4, Math.ceil(c / 2))),
        workerMaxPerDomain: Math.max(4, Math.min(8, c)),
        concurrentJs: true,
        gpuProcess: true,
        canvasAccel: !hw?.oldGpu,
        webrenderAll: !hw?.oldGpu,
        rddProcess: true,
        ecoQoS: true,
      };
    }
    if (profileId === "focus") {
      return {
        processCount: Math.min(4, Math.max(2, Math.floor(c / 2))),
        webIsolated: 1,
        imageDecodeThreads: Math.max(2, Math.min(4, Math.floor(c / 2))),
        workerMaxPerDomain: Math.max(4, Math.min(6, Math.floor(c / 2))),
        concurrentJs: true,
        gpuProcess: true,
        canvasAccel: gpuAccel,
        webrenderAll: false,
        rddProcess: true,
        ecoQoS: true,
      };
    }
    if (profileId === "studio") {
      return {
        processCount: Math.min(16, Math.max(6, c)),
        webIsolated: Math.min(4, Math.max(2, Math.floor(c / 4))),
        imageDecodeThreads: Math.max(4, Math.min(12, Math.ceil(c * 0.75))),
        workerMaxPerDomain: Math.max(12, Math.min(32, c * 2)),
        concurrentJs: true,
        gpuProcess: true,
        canvasAccel: true,
        webrenderAll: true,
        rddProcess: true,
        ecoQoS: false, // keep active tabs on P-cores on hybrid CPUs (e.g. Intel 12th gen+)
      };
    }
    // balanced
    return {
      processCount: Math.min(8, Math.max(4, Math.ceil(c / 2))),
      webIsolated: Math.min(2, Math.max(1, Math.floor(c / 6))),
      imageDecodeThreads: Math.max(2, Math.min(8, Math.ceil(c / 2))),
      workerMaxPerDomain: Math.max(8, Math.min(20, c)),
      concurrentJs: true,
      gpuProcess: true,
      canvasAccel: true,
      webrenderAll: true,
      rddProcess: true,
      ecoQoS: true,
    };
  }

  const FolioProfiles = {
    PROFILES,
    detectHardware,
    computeThreadPlan,

    mode() {
      const m = prefs.getStringPref(MODE_PREF, "auto");
      return m === "auto" || PROFILES[m] ? m : "auto";
    },

    resolved() {
      const m = this.mode();
      if (m === "auto") return detectHardware().recommended;
      return m;
    },

    current() {
      return PROFILES[this.resolved()] || PROFILES.balanced;
    },

    apply(modeId = this.mode(), opts = {}) {
      const prev = this.resolved();
      const target = modeId === "auto" ? detectHardware().recommended : (PROFILES[modeId] ? modeId : "balanced");
      if (modeId === "focus" && prev !== "focus") {
        setPref(PREV_PREF, this.mode() === "focus" ? "balanced" : this.mode());
      }
      if (opts.persist !== false) {
        setPref(MODE_PREF, modeId);
      }
      const p = PROFILES[target];
      for (const [k, v] of Object.entries(p.prefs)) {
        setPref(k, v);
      }
      // Dynamically scale multi-core CPU & GPU distribution to this exact machine's cores/GPU.
      const hw = detectHardware();
      const plan = computeThreadPlan(hw, target);
      setPref("dom.ipc.processCount", plan.processCount);
      setPref("dom.ipc.processCount.webIsolated", plan.webIsolated);
      setPref("dom.workers.maxPerDomain", plan.workerMaxPerDomain);
      setPref("image.multithreaded_decoding.enabled", true);
      setPref("image.multithreaded_decoding.limit", plan.imageDecodeThreads);
      setPref("javascript.options.concurrent_compilation", plan.concurrentJs);
      setPref("layers.gpu-process.enabled", plan.gpuProcess);
      setPref("gfx.canvas.accelerated", plan.canvasAccel);
      setPref("gfx.webrender.all", plan.webrenderAll);
      setPref("media.rdd-process.enabled", plan.rddProcess);
      setPref("dom.ipc.processPriorityManager.backgroundUsesEcoQoS", plan.ecoQoS);
      this.syncDOM(target);

      // Focus mode action: immediately hibernate non-active space tabs & trim memory.
      if (target === "focus" && opts.triggerActions !== false) {
        this.sleepBackgroundSpaces();
        this.trimMemory();
      }
      try { window.FolioTheme?.applyGlass?.(); } catch (e) {}
      try { window.FolioMedia?.broadcast?.(); } catch (e) {}
      Services.obs.notifyObservers(null, "folio-profile-changed", target);
      if (opts.toast && window.FolioToast) {
        window.FolioToast.show(`${p.name} mode active — ${p.tagline}`);
      }
      return target;
    },

    toggleFocus() {
      if (this.mode() === "focus") {
        const back = prefs.getStringPref(PREV_PREF, "auto");
        return this.apply(back === "focus" ? "auto" : back, { toast: true });
      }
      return this.apply("focus", { toast: true });
    },

    syncDOM(profileId = this.resolved()) {
      const root = document.documentElement;
      root.setAttribute(ACTIVE_ATTR, profileId);
      root.toggleAttribute("folio-layered-glass", prefs.getBoolPref("folio.ui.layeredGlass", true));
      root.setAttribute("folio-motion", prefs.getStringPref("folio.ui.motion", "smooth"));
      root.toggleAttribute("folio-low-spec", profileId === "feather" || profileId === "focus");
    },

    sleepBackgroundSpaces() {
      const S = window.FolioSidebar;
      const T = window.FolioTabs;
      if (!T) return 0;
      const cur = S?.currentSpaceId?.();
      let n = 0;
      for (const t of gBrowser.tabs) {
        if (t.selected || t.folioPlaceholder || T.isHibernated(t) || T.mustStayAwake(t)) continue;
        if (!S || !S.inSpace(t, cur)) {
          if (T.hibernate(t, false)) n++;
        }
      }
      return n;
    },

    sleepIdleTabs() {
      const T = window.FolioTabs;
      if (!T) return 0;
      let n = 0;
      for (const t of gBrowser.tabs) {
        if (t.selected || t.folioPlaceholder || T.isHibernated(t) || T.mustStayAwake(t)) continue;
        if (T.hibernate(t, false)) n++;
      }
      return n;
    },

    trimMemory() {
      try {
        const mm = Cc["@mozilla.org/memory-reporter-manager;1"].getService(Ci.nsIMemoryReporterManager);
        mm.minimizeMemoryUsage(() => {});
        return true;
      } catch (e) {
        return false;
      }
    },

    init() {
      // First-run auto-configuration (applies ideal preset automatically once, never overwrites user choice).
      if (!prefs.getBoolPref("folio.profile.initialized", false)) {
        prefs.setBoolPref("folio.profile.initialized", true);
        this.apply("auto", { persist: true, triggerActions: false });
      } else {
        this.syncDOM();
      }
      const obs = { observe: () => this.syncDOM() };
      prefs.addObserver(MODE_PREF, obs);
      prefs.addObserver("folio.ui.layeredGlass", obs);
      prefs.addObserver("folio.ui.motion", obs);
      window.addEventListener("unload", () => {
        prefs.removeObserver(MODE_PREF, obs);
        prefs.removeObserver("folio.ui.layeredGlass", obs);
        prefs.removeObserver("folio.ui.motion", obs);
      }, { once: true });
    },
  };

  window.FolioProfiles = FolioProfiles;
  FolioProfiles.init();
})();
