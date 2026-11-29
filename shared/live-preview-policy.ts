/** Limits include the base64 Data URL, so the actual JPEG is smaller. */
export const PREVIEW_MAX_JPEG_LENGTH = 65_536;
export const PREVIEW_FRAME_INTERVAL_MS = 5_000;
export const PREVIEW_WATCH_INTERVAL_MS = 10_000;
export const PREVIEW_WATCH_TTL_MS = 30_000;
export const PREVIEW_MAX_WIDTH = 800;
export const PREVIEW_MAX_HEIGHT = 900;
export const PREVIEW_JPEG_QUALITY = .45;
export const PREVIEW_MAX_VIEWERS = 8;

export type PreviewMode = "image" | "video";

/** Keep one budget across effect restarts. Times use the monotonic performance clock. */
export class PreviewCadence {
  private capturing = false;
  private captureAfter = 0;
  private sendAfter = 0;

  beginCapture(now: number): boolean {
    if (this.capturing || now < this.captureAfter || now < this.sendAfter) return false;
    this.capturing = true;
    return true;
  }

  /** Reserve before awaiting transport; even a lost acknowledgement consumes the slot. */
  reserveSend(now: number): boolean {
    if (now < this.sendAfter) return false;
    this.sendAfter = now + PREVIEW_FRAME_INTERVAL_MS;
    return true;
  }

  finishCapture(now: number): void {
    this.capturing = false;
    this.captureAfter = now + PREVIEW_FRAME_INTERVAL_MS;
  }
}

/** Fit landscape and portrait screens inside the same budget without stretching. */
export function previewDimensions(width: number, height: number): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new RangeError("Preview dimensions must be positive and finite");
  }
  const scale = Math.min(1, PREVIEW_MAX_WIDTH / width, PREVIEW_MAX_HEIGHT / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

type Viewer = { mode: PreviewMode; expiresAt: number; frameRequest: number };

/** Short leases stop capture even when a viewer disappears without sending unwatch. */
export class PreviewDemand {
  private viewers = new Map<string, Viewer>();
  private nextFrameRequest = 0;

  private prune(now: number): void {
    for (const [viewer, lease] of this.viewers) {
      if (lease.expiresAt <= now) this.viewers.delete(viewer);
    }
  }

  /** True only when this watch introduces a new image viewer, not on heartbeats. */
  watch(viewer: string, mode: PreviewMode = "image", now = Date.now()): boolean {
    this.prune(now);
    if (!viewer.trim() || viewer.length > 80 || !["image", "video"].includes(mode)) return false;
    const previous = this.viewers.get(viewer);
    if (!previous && this.viewers.size >= PREVIEW_MAX_VIEWERS) return false;
    const initialFrame = mode === "image" && previous?.mode !== "image";
    this.viewers.set(viewer, { mode, expiresAt: now + PREVIEW_WATCH_TTL_MS,
      frameRequest: initialFrame ? ++this.nextFrameRequest : mode === "image" ? previous!.frameRequest : 0 });
    return initialFrame;
  }

  unwatch(viewer: string): void { this.viewers.delete(viewer); }

  activeViewers(now = Date.now()): string[] {
    this.prune(now);
    return [...this.viewers.keys()];
  }

  hasImageViewers(now = Date.now()): boolean {
    this.prune(now);
    return [...this.viewers.values()].some(lease => lease.mode === "image");
  }

  needsInitialFrame(now = Date.now()): boolean { return this.frameRequestVersion(now) > 0; }

  /** Take before capture; requests received during capture remain pending afterwards. */
  frameRequestVersion(now = Date.now()): number {
    this.prune(now);
    return Math.max(0, ...[...this.viewers.values()].map(lease => lease.frameRequest));
  }

  /** Call only after successfully sending a frame. */
  frameSent(version: number): void {
    for (const lease of this.viewers.values()) {
      if (lease.frameRequest <= version) lease.frameRequest = 0;
    }
  }
}
