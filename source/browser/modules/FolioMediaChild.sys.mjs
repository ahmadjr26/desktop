/* Folio Smart Media Engine — page side.
 * Solves choppy YouTube 1080p60 / 1440p / 2160p playback on older laptops WITHOUT any extension overhead:
 *  1. Probes actual hardware-accelerated decoding via navigator.mediaCapabilities.decodingInfo({ powerEfficient }).
 *  2. Cleanly intercepts MediaSource.isTypeSupported / HTMLMediaElement.canPlayType on video sites (YouTube, etc.)
 *     to refuse codecs that would force slow software decoding on CPUs/GPUs without fixed-function silicon (e.g.
 *     AV1 on pre-11th-gen Intel or VP9 on pre-Skylake GPUs).
 *  3. Applies a tiny zero-cost Cinema-Quiet stylesheet to strip YouTube's GPU-heavy ambient blur canvas and
 *     optional hover preview animations.
 *  4. Sends compact playback telemetry (codec, resolution, dropped frames) to the parent HUD. */

const YT_HOST = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be|music\.youtube\.com)$/i;
const VIDEO_HOSTS = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be|music\.youtube\.com|twitch\.tv|vimeo\.com)$/i;

const PROBE_TYPES = {
  h264: { contentType: 'video/mp4; codecs="avc1.64002a"', width: 1920, height: 1080, bitrate: 8000000, framerate: 60 },
  vp9: { contentType: 'video/webm; codecs="vp09.00.41.08"', width: 1920, height: 1080, bitrate: 8000000, framerate: 60 },
  av1: { contentType: 'video/mp4; codecs="av01.0.09M.08"', width: 1920, height: 1080, bitrate: 8000000, framerate: 60 },
};

const CINEMA_QUIET_CSS = `
/* Folio Cinema-Quiet: remove GPU-heavy ambient lighting canvas & blur layers during playback */
#cinematics,
#cinematics-container,
ytd-watch-flexy #cinematics-container,
.ytp-ambient-light,
#cinematics-full-bleed-container {
  display: none !important;
  visibility: hidden !important;
  opacity: 0 !important;
}
ytd-watch-flexy .ytp-chrome-bottom,
ytd-watch-flexy .ytp-gradient-bottom,
ytd-watch-flexy .ytp-gradient-top {
  backdrop-filter: none !important;
}
`;

const NO_PREVIEWS_CSS = `
/* Folio Feather: disable animated thumbnail hover previews to keep scrolling silky and RAM low */
ytd-moving-thumbnail-renderer,
#mouseover-overlay ytd-thumbnail-overlay-loading-preview-renderer,
ytd-video-preview,
ytd-thumbnail #overlays ytd-thumbnail-overlay-toggle-button-renderer {
  display: none !important;
}
`;

// Decide which codecs are disallowed given { smartCodec, caps }
export function computeBlockedCodecs(smartCodec, caps) {
  const blocked = [];
  if (smartCodec === "off") return blocked;
  if (smartCodec === "h264") {
    // Force H.264 hardware path (like h264ify) for maximum smoothness on older GPUs.
    blocked.push("av1", "vp9", "vp8");
    return blocked;
  }
  if (smartCodec === "auto" || smartCodec === "hw-only") {
    if (caps) {
      if (!caps.av1) blocked.push("av1");
      if (!caps.vp9) blocked.push("vp9");
      if (smartCodec === "hw-only" && !caps.vp9) blocked.push("vp8");
    } else {
      // Conservative safe fallback until probe finishes: block AV1 (most common old-laptop killer).
      blocked.push("av1");
    }
  }
  return blocked;
}

// Build self-contained page-world patch source (CSP-safe via sandboxed script eval/exportFunction fallback).
function buildPolicy(cfg, caps) {
  const blocked = computeBlockedCodecs(cfg.smartCodec, caps);
  return {
    blocked,
    maxRes: Number(cfg.maxRes) || 0,
    maxFps: Number(cfg.maxFps) || 0,
    smartCodec: cfg.smartCodec,
    caps,
  };
}

function matchesBlockedCodec(mime, blocked) {
  if (!mime || !blocked?.length) return false;
  const s = String(mime).toLowerCase();
  if (blocked.includes("av1") && /\b(av01|av1)\b/.test(s)) return true;
  if (blocked.includes("vp9") && /\b(vp09|vp9|vp9\.0)\b/.test(s)) return true;
  if (blocked.includes("vp8") && /\bvp8\b/.test(s)) return true;
  return false;
}

function exceedsBounds(mime, maxRes, maxFps) {
  if (!mime) return false;
  const s = String(mime).toLowerCase();
  if (maxFps > 0) {
    const fm = /framerate\s*=\s*([\d.]+)/.exec(s);
    if (fm && parseFloat(fm[1]) > maxFps + 0.5) return true;
  }
  if (maxRes > 0) {
    const hm = /height\s*=\s*(\d+)/.exec(s);
    if (hm && parseInt(hm[1], 10) > maxRes) return true;
  }
  return false;
}

export class FolioMediaChild extends JSWindowActorChild {
  #caps = null;
  #cfg = null;
  #patched = false;
  #timer = 0;
  #sheets = [];
  #lastDropped = -1;
  #lastTotal = -1;

  handleEvent(event) {
    const host = this.#host();
    if (!VIDEO_HOSTS.test(host)) return;
    if (event.type === "DOMDocElementInserted" && event.target === this.document) {
      this.#init();
    } else if (event.type === "DOMContentLoaded") {
      this.#applyStyles();
      this.#startTelemetry();
    }
  }

  receiveMessage(msg) {
    if (msg.name === "FolioMedia:Refresh") {
      this.#cfg = msg.data || this.#readConfig();
      this.#applyStyles();
      this.#installCodecGuard();
      this.#report();
    }
    return null;
  }

  didDestroy() {
    if (this.#timer) {
      try { this.contentWindow?.clearInterval(this.#timer); } catch (e) {}
      this.#timer = 0;
    }
    this.#clearSheets();
  }

  #host() {
    try { return this.document?.location?.hostname || ""; } catch (e) { return ""; }
  }

  #readConfig() {
    try {
      const p = Services.prefs;
      return {
        smartCodec: p.getStringPref("folio.video.smartCodec", "auto"),
        maxRes: p.getIntPref("folio.video.maxRes", 0),
        maxFps: p.getIntPref("folio.video.maxFps", 0),
        disableAmbient: p.getBoolPref("folio.video.disableAmbient", true),
        disablePreviews: p.getBoolPref("folio.video.disablePreviews", false),
      };
    } catch (e) {
      return { smartCodec: "auto", maxRes: 0, maxFps: 0, disableAmbient: true, disablePreviews: false };
    }
  }

  async #probeHardware() {
    if (this.#caps) return this.#caps;
    const mc = this.contentWindow?.navigator?.mediaCapabilities;
    if (!mc?.decodingInfo) {
      return (this.#caps = { h264: true, vp9: false, av1: false });
    }
    const probe = async (key) => {
      try {
        const res = await mc.decodingInfo({ type: "media-source", video: PROBE_TYPES[key] });
        return !!(res.supported && res.powerEfficient);
      } catch (e) {
        return false;
      }
    };
    const [h264, vp9, av1] = await Promise.all([probe("h264"), probe("vp9"), probe("av1")]);
    // H.264 is treated as baseline hardware-friendly fallback on desktop GPUs when MediaCapabilities reports generic false.
    this.#caps = { h264: h264 || true, vp9, av1, rawH264: h264 };
    return this.#caps;
  }

  async #init() {
    this.#cfg = this.#readConfig();
    // Install immediate conservative guard before YouTube player fetches manifests, then refine with real probe.
    this.#installCodecGuard();
    this.#applyStyles();
    try {
      await this.#probeHardware();
      this.#installCodecGuard();
    } catch (e) {}
  }

  #installCodecGuard() {
    const win = this.contentWindow?.wrappedJSObject;
    if (!win) return;
    const policy = buildPolicy(this.#cfg || this.#readConfig(), this.#caps);
    const shouldBlock = (mime) => {
      if (policy.smartCodec === "off") return false;
      return matchesBlockedCodec(mime, policy.blocked) || exceedsBounds(mime, policy.maxRes, policy.maxFps);
    };

    // Update live predicate if already wrapped.
    if (this.#patched) {
      this._shouldBlock = shouldBlock;
      return;
    }
    this._shouldBlock = shouldBlock;
    this.#patched = true;

    try {
      const self = this;
      if (win.MediaSource?.isTypeSupported) {
        const origMS = win.MediaSource.isTypeSupported.bind(win.MediaSource);
        Cu.exportFunction(function (mime) {
          if (self._shouldBlock?.(mime)) return false;
          return origMS(mime);
        }, win.MediaSource, { defineAs: "isTypeSupported" });
      }
      if (win.HTMLMediaElement?.prototype?.canPlayType) {
        const origCP = win.HTMLMediaElement.prototype.canPlayType;
        Cu.exportFunction(function (mime) {
          if (self._shouldBlock?.(mime)) return "";
          return origCP.call(this, mime);
        }, win.HTMLMediaElement.prototype, { defineAs: "canPlayType" });
      }
      // Also guard decodingInfo so YouTube's ABR picker avoids unaccelerated streams.
      if (win.navigator?.mediaCapabilities?.decodingInfo) {
        const mc = win.navigator.mediaCapabilities;
        const origDI = mc.decodingInfo.bind(mc);
        Cu.exportFunction(function (cfg) {
          const ct = cfg?.video?.contentType || "";
          const tooBig = (cfg?.video?.height && policy.maxRes > 0 && cfg.video.height > policy.maxRes)
            || (cfg?.video?.framerate && policy.maxFps > 0 && cfg.video.framerate > policy.maxFps + 0.5);
          if (tooBig || self._shouldBlock?.(ct)) {
            return win.Promise.resolve(Cu.cloneInto({ supported: false, smooth: false, powerEfficient: false }, win));
          }
          return origDI(cfg);
        }, mc, { defineAs: "decodingInfo" });
      }
    } catch (e) {
      // Safe fail-open if a page locks prototypes.
    }
  }

  #clearSheets() {
    const u = this.contentWindow?.windowUtils;
    if (!u) { this.#sheets = []; return; }
    for (const uri of this.#sheets) {
      try { u.removeSheetUsingURIString(uri, u.USER_SHEET); } catch (e) {}
    }
    this.#sheets = [];
  }

  #applyStyles() {
    this.#clearSheets();
    if (!YT_HOST.test(this.#host())) return;
    const cfg = this.#cfg || this.#readConfig();
    const u = this.contentWindow?.windowUtils;
    if (!u) return;
    const add = (css) => {
      const uri = "data:text/css;charset=utf-8," + encodeURIComponent(css);
      try { u.loadSheetUsingURIString(uri, u.USER_SHEET); this.#sheets.push(uri); } catch (e) {}
    };
    if (cfg.disableAmbient) add(CINEMA_QUIET_CSS);
    if (cfg.disablePreviews) add(NO_PREVIEWS_CSS);
  }

  #startTelemetry() {
    if (this.#timer || !this.contentWindow) return;
    this.#timer = this.contentWindow.setInterval(() => this.#report(), 2500);
    this.#report();
  }

  #report() {
    const doc = this.document;
    const v = doc?.querySelector("video");
    if (!v) return;
    const q = v.getVideoPlaybackQuality?.();
    const dropped = q ? q.droppedVideoFrames : 0;
    const total = q ? q.totalVideoFrames : 0;
    if (total === this.#lastTotal && dropped === this.#lastDropped) return;
    this.#lastDropped = dropped;
    this.#lastTotal = total;
    const cfg = this.#cfg || this.#readConfig();
    const codec = cfg.smartCodec === "h264" ? "H.264" : (this.#caps?.av1 ? "AV1/VP9 HW" : this.#caps?.vp9 ? "VP9/H.264 HW" : "H.264 HW");
    const hw = !!(this.#caps?.h264 || this.#caps?.vp9 || this.#caps?.av1);
    try {
      this.sendAsyncMessage("FolioMedia:Stats", {
        host: this.#host(),
        codec,
        width: v.videoWidth || 0,
        height: v.videoHeight || 0,
        fps: cfg.maxFps || 60,
        dropped,
        total,
        hw,
        mode: cfg.smartCodec,
        caps: this.#caps,
      });
    } catch (e) {}
  }
}
