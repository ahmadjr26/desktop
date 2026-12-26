/* Folio Smart Media Engine — parent side.
 * Relays lightweight codec/playback telemetry from YouTube/video tabs to the browser window HUD & Settings
 * without touching any external network or storing browsing history. */

const gTabStats = new Map(); // browser -> { host, codec, width, height, fps, dropped, total, hw, updated }

export class FolioMediaParent extends JSWindowActorParent {
  receiveMessage(msg) {
    const b = this.browsingContext?.top?.embedderElement;
    if (!b) return null;
    if (msg.name === "FolioMedia:Stats") {
      const d = msg.data || {};
      const entry = {
        host: String(d.host || "").slice(0, 80),
        codec: String(d.codec || "").slice(0, 24),
        width: Math.max(0, Number(d.width) || 0),
        height: Math.max(0, Number(d.height) || 0),
        fps: Math.max(0, Number(d.fps) || 0),
        dropped: Math.max(0, Number(d.dropped) || 0),
        total: Math.max(0, Number(d.total) || 0),
        hw: !!d.hw,
        mode: String(d.mode || "auto").slice(0, 16),
        caps: d.caps && typeof d.caps === "object" ? {
          h264: !!d.caps.h264,
          vp9: !!d.caps.vp9,
          av1: !!d.caps.av1,
        } : null,
        updated: Date.now(),
      };
      gTabStats.set(b, entry);
      try {
        b.ownerGlobal?.FolioMedia?.onStats(b, entry);
      } catch (e) {}
    } else if (msg.name === "FolioMedia:GetConfig") {
      return getMediaConfig();
    }
    return null;
  }

  didDestroy() {
    const b = this.browsingContext?.top?.embedderElement;
    if (b) gTabStats.delete(b);
  }
}

export function getMediaConfig() {
  const p = Services.prefs;
  return {
    smartCodec: p.getStringPref("folio.video.smartCodec", "auto"), // "auto" | "h264" | "hw-only" | "off"
    maxRes: p.getIntPref("folio.video.maxRes", 0),                 // 0 = unlimited, 720, 1080, 1440, 2160
    maxFps: p.getIntPref("folio.video.maxFps", 0),                 // 0 = unlimited, 30, 60
    disableAmbient: p.getBoolPref("folio.video.disableAmbient", true),
    disablePreviews: p.getBoolPref("folio.video.disablePreviews", false),
  };
}

export function getStatsForBrowser(browser) {
  return gTabStats.get(browser) || null;
}

export function clearStatsForBrowser(browser) {
  gTabStats.delete(browser);
}
