/* Folio Smart Media bootstrap & live telemetry bridge.
 * Only registers the lightweight FolioMedia actor when video optimization is enabled (zero overhead when off). */
(() => {
  const prefs = Services.prefs;
  const PREFS = [
    "folio.video.smartCodec",
    "folio.video.maxRes",
    "folio.video.maxFps",
    "folio.video.disableAmbient",
    "folio.video.disablePreviews",
  ];

  const FolioMedia = {
    _registered: false,
    _stats: new WeakMap(),
    _latest: null,
    _listeners: new Set(),

    config() {
      return {
        smartCodec: prefs.getStringPref("folio.video.smartCodec", "auto"),
        maxRes: prefs.getIntPref("folio.video.maxRes", 0),
        maxFps: prefs.getIntPref("folio.video.maxFps", 0),
        disableAmbient: prefs.getBoolPref("folio.video.disableAmbient", true),
        disablePreviews: prefs.getBoolPref("folio.video.disablePreviews", false),
      };
    },

    active() {
      const c = this.config();
      return c.smartCodec !== "off" || c.disableAmbient || c.disablePreviews || c.maxRes > 0 || c.maxFps > 0;
    },

    registerIfNeeded() {
      if (this._registered || !this.active()) return;
      this._registered = true;
      try {
        ChromeUtils.registerWindowActor("FolioMedia", {
          parent: { esModuleURI: "resource:///modules/FolioMediaParent.sys.mjs" },
          child: {
            esModuleURI: "resource:///modules/FolioMediaChild.sys.mjs",
            events: {
              DOMDocElementInserted: { capture: true },
              DOMContentLoaded: {},
            },
          },
          allFrames: false,
          matches: [
            "*://*.youtube.com/*",
            "*://youtube.com/*",
            "*://*.youtube-nocookie.com/*",
            "*://youtu.be/*",
            "*://*.twitch.tv/*",
            "*://*.vimeo.com/*",
          ],
          safeForUntrustedWebProcess: true,
        });
      } catch (e) { /* registered in another window */ }
    },

    broadcast() {
      this.registerIfNeeded();
      const cfg = this.config();
      try {
        for (const b of gBrowser.browsers) {
          try {
            b.browsingContext?.currentWindowGlobal?.getActor("FolioMedia")?.sendAsyncMessage("FolioMedia:Refresh", cfg);
          } catch (e) {}
        }
      } catch (e) {}
    },

    onStats(browser, entry) {
      this._stats.set(browser, entry);
      if (browser === gBrowser.selectedBrowser) {
        this._latest = entry;
      }
      for (const fn of this._listeners) {
        try { fn(entry, browser); } catch (e) {}
      }
    },

    currentStats() {
      try {
        return this._stats.get(gBrowser.selectedBrowser) || this._latest || null;
      } catch (e) {
        return this._latest || null;
      }
    },

    subscribe(fn) {
      this._listeners.add(fn);
      return () => this._listeners.delete(fn);
    },

    // Probe HW decode capability locally inside settings/chrome (cached).
    _probeCache: null,
    async probeCapabilities() {
      if (this._probeCache) return this._probeCache;
      const mc = navigator.mediaCapabilities;
      if (!mc?.decodingInfo) return (this._probeCache = { h264: true, vp9: false, av1: false });
      const test = async (contentType) => {
        try {
          const r = await mc.decodingInfo({
            type: "media-source",
            video: { contentType, width: 1920, height: 1080, bitrate: 8000000, framerate: 60 },
          });
          return { supported: !!r.supported, hw: !!(r.supported && r.powerEfficient) };
        } catch (e) {
          return { supported: false, hw: false };
        }
      };
      const [h264, vp9, av1] = await Promise.all([
        test('video/mp4; codecs="avc1.64002a"'),
        test('video/webm; codecs="vp09.00.41.08"'),
        test('video/mp4; codecs="av01.0.09M.08"'),
      ]);
      this._probeCache = { h264: h264.hw || h264.supported, vp9: vp9.hw, av1: av1.hw, raw: { h264, vp9, av1 } };
      return this._probeCache;
    },
  };

  window.FolioMedia = FolioMedia;
  FolioMedia.registerIfNeeded();

  const obs = { observe: () => FolioMedia.broadcast() };
  for (const p of PREFS) prefs.addObserver(p, obs);
  window.addEventListener("unload", () => {
    for (const p of PREFS) prefs.removeObserver(p, obs);
  }, { once: true });
})();
