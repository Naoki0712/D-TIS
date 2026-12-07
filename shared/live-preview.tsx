import { useEffect, useRef, useState, type ReactNode } from "react";
import { toJpeg } from "html-to-image";
import { previewFontCss } from "./preview-fonts";
import { PreviewCadence, PreviewDemand, previewDimensions, PREVIEW_JPEG_QUALITY,
  PREVIEW_MAX_JPEG_LENGTH, PREVIEW_WATCH_INTERVAL_MS, PREVIEW_WATCH_TTL_MS } from "./live-preview-policy";
import type { DeviceChannel } from "./cloud";

function iceServers(): RTCIceServer[] {
  try {
    const value = import.meta.env.VITE_WEBRTC_ICE_SERVERS;
    if (value) { const parsed: unknown = JSON.parse(value); if (Array.isArray(parsed)) return parsed; }
  } catch { /* Fall back to STUN and the image preview. */ }
  return [{ urls: "stun:stun.l.google.com:19302" }];
}
const err = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Capture the actual rendered Signage DOM, only while an image viewer needs it. */
export function SignageSharing({ channel, outputId }: { channel: DeviceChannel | null; outputId?: string }) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState("");
  // Stream/output/channel changes must not create an independent capture/send budget.
  // An old asynchronous capture keeps the lock until it actually finishes.
  const cadence = useRef(new PreviewCadence()).current;
  useEffect(() => {
    if (!channel) return;
    let alive = true, lastJpeg = "";
    const demand = new PreviewDemand();
    const peers = new Map<string, RTCPeerConnection>();
    const pendingIce = new Map<string, RTCIceCandidateInit[]>();
    function closePeer(viewer: string) {
      const pc = peers.get(viewer);
      peers.delete(viewer); pendingIce.delete(viewer);
      if (pc) { pc.onconnectionstatechange = null; pc.onicecandidate = null; pc.close(); }
    }
    async function offer(viewer: string) {
      if (!stream || peers.has(viewer) || peers.size >= 8) return;
      const pc = new RTCPeerConnection({ iceServers: iceServers() });
      peers.set(viewer, pc);
      for (const track of stream.getTracks()) pc.addTrack(track, stream);
      pc.onicecandidate = event => { if (alive && event.candidate) void channel!.send({ type: "rtc-ice", viewer, from: "signage", candidate: event.candidate.toJSON() }).catch(() => {}); };
      pc.onconnectionstatechange = () => {
        if (["failed", "closed", "disconnected"].includes(pc.connectionState)) closePeer(viewer);
      };
      try {
        await pc.setLocalDescription(await pc.createOffer());
        if (alive && peers.get(viewer) === pc) await channel!.send({ type: "rtc-offer", viewer, description: pc.localDescription!.toJSON() });
      } catch (error) { if (peers.get(viewer) === pc) closePeer(viewer); if (alive) setError(err(error)); }
    }
    const off = channel.on(message => {
      if (message.type === "watch" && typeof message.viewer === "string" && message.viewer.length > 0 && message.viewer.length <= 80) {
        // Older Controllers omit preview and continue to receive images.
        demand.watch(message.viewer, message.preview === "video" ? "video" : "image");
        if (stream && demand.activeViewers().includes(message.viewer)) void offer(message.viewer);
      }
      if (message.type === "unwatch" && typeof message.viewer === "string") {
        demand.unwatch(message.viewer); closePeer(message.viewer);
      }
      if (message.type === "rtc-answer" && typeof message.viewer === "string") {
        const viewer = message.viewer, pc = peers.get(viewer);
        if (pc && !pc.remoteDescription && message.description) void pc.setRemoteDescription(message.description as RTCSessionDescriptionInit).then(async () => {
          for (const candidate of pendingIce.get(viewer) ?? []) await pc.addIceCandidate(candidate);
          pendingIce.delete(viewer);
        }).catch(error => { if (alive) setError(err(error)); });
      }
      if (message.type === "rtc-ice" && message.from === "controller" && typeof message.viewer === "string" && message.candidate) {
        const pc = peers.get(message.viewer);
        if (pc?.remoteDescription) void pc.addIceCandidate(message.candidate as RTCIceCandidateInit).catch(() => {});
        else if (pc) pendingIce.set(message.viewer, [...(pendingIce.get(message.viewer) ?? []), message.candidate as RTCIceCandidateInit].slice(-64));
      }
    });
    const timer = window.setInterval(() => {
      const now = Date.now(), viewers = new Set(demand.activeViewers(now));
      for (const viewer of peers.keys()) if (!viewers.has(viewer)) closePeer(viewer);
      if (!demand.hasImageViewers(now)) return;
      const element = document.querySelector<HTMLElement>(".signage");
      if (!element || !element.scrollWidth || !element.scrollHeight) return;
      if (!cadence.beginCapture(performance.now())) return;
      const requestVersion = demand.frameRequestVersion(now);
      void (async () => {
        try {
          const fonts = await previewFontCss(element);
          if (!alive || !demand.hasImageViewers()) return;
          const dimensions = previewDimensions(element.scrollWidth, element.scrollHeight);
          let jpeg = "";
          // Keep a hard payload budget even for detailed custom layouts.
          for (const scale of [1, .75, .5]) {
            jpeg = await toJpeg(element, { quality: PREVIEW_JPEG_QUALITY * scale, pixelRatio: 1,
              canvasWidth: Math.max(1, Math.round(dimensions.width * scale)), canvasHeight: Math.max(1, Math.round(dimensions.height * scale)),
              fontEmbedCSS: fonts, backgroundColor: getComputedStyle(document.body).backgroundColor,
              filter: node => !(node instanceof HTMLElement && node.hasAttribute("data-preview-ignore")) });
            // Leaving the preview also cancels a capture already in progress.
            if (!alive || !demand.hasImageViewers()) return;
            if (jpeg.length < PREVIEW_MAX_JPEG_LENGTH) break;
          }
          if (jpeg.length >= PREVIEW_MAX_JPEG_LENGTH) {
            setError("画像が大きいためプレビューを送信できません。映像での画面共有を使用してください。"); return;
          }
          const checkedAt = new Date().toISOString();
          // Enforce the budget at the send boundary too, independently of timers,
          // watch messages and asynchronous rendering duration.
          if (!cadence.reserveSend(performance.now())) return;
          if (jpeg !== lastJpeg || demand.needsInitialFrame()) {
            await channel.send({ type: "frame", jpeg, capturedAt: checkedAt, outputId: outputId ?? "primary", width: element.scrollWidth, height: element.scrollHeight });
            if (!alive) return;
            lastJpeg = jpeg; demand.frameSent(requestVersion);
          } else {
            // A small response keeps a static image fresh without resending it.
            await channel.send({ type: "preview-status", checkedAt, outputId: outputId ?? "primary" });
          }
          if (alive) setError("");
        } catch (error) { if (alive) setError(`画像プレビュー: ${err(error)}`); }
        finally { cadence.finishCapture(performance.now()); }
      })();
    }, 500);
    // Wake existing viewers after the local screen-sharing stream changes.
    void channel.send({ type: stream ? "rtc-ready" : "rtc-ended" }).catch(() => {});
    return () => {
      alive = false; off(); window.clearInterval(timer);
      for (const viewer of peers.keys()) closePeer(viewer);
    };
  }, [channel, stream, outputId, cadence]);
  useEffect(() => () => { stream?.getTracks().forEach(track => track.stop()); }, [stream]);
  async function share() {
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("このブラウザーは画面共有に対応していません。画像プレビューを使用します。");
      const next = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 10, max: 15 } }, audio: false });
      next.getVideoTracks()[0].onended = () => setStream(null);
      setStream(next); setError("");
    } catch (error) { setError(err(error)); }
  }
  return <aside className="signage-sharing" data-preview-ignore>
    <button type="button" disabled={!channel} onClick={() => {
      if (stream) { stream.getTracks().forEach(track => track.stop()); setStream(null); }
      else void share();
    }}>{stream ? "画面共有を停止" : "映像で画面を共有"}</button>
    {error && <span role="status">{error}</span>}
  </aside>;
}

export function LivePreview({ channel, online, fallback }: { channel: DeviceChannel | null; online: boolean; fallback?: ReactNode }) {
  const [frame, setFrame] = useState<{ jpeg: string; at: string; output: string } | null>(null);
  const [remote, setRemote] = useState<MediaStream | null>(null);
  const [lastResponse, setLastResponse] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  const [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => { if (video.current) video.current.srcObject = remote; }, [remote, online]);
  useEffect(() => {
    const changed = () => setVisible(document.visibilityState !== "hidden");
    const hide = () => setVisible(false);
    document.addEventListener("visibilitychange", changed);
    window.addEventListener("pagehide", hide); window.addEventListener("pageshow", changed);
    return () => { document.removeEventListener("visibilitychange", changed); window.removeEventListener("pagehide", hide); window.removeEventListener("pageshow", changed); };
  }, []);
  useEffect(() => { setFrame(null); setLastResponse(0); setError(""); }, [channel]);
  useEffect(() => {
    setRemote(null);
    if (!channel || !online || !visible) return;
    const viewer = crypto.randomUUID();
    let alive = true, pc: RTCPeerConnection | null = null;
    let mode: "image" | "video" = "image";
    let ice: RTCIceCandidateInit[] = [];
    const watch = () => {
      if (!alive) return;
      void channel.send({ type: "watch", viewer, preview: mode }).catch(error => { if (alive) setError(err(error)); });
      setNow(Date.now());
    };
    function setMode(next: "image" | "video") { if (mode !== next) { mode = next; watch(); } }
    function closePeer() {
      const current = pc; pc = null; ice = [];
      if (current) { current.ontrack = null; current.onconnectionstatechange = null; current.onicecandidate = null; current.close(); }
    }
    async function accept(description: RTCSessionDescriptionInit) {
      const queuedIce = ice;
      closePeer(); ice = queuedIce; setMode("image");
      const current = new RTCPeerConnection({ iceServers: iceServers() }); pc = current;
      current.onicecandidate = event => { if (alive && event.candidate) void channel!.send({ type: "rtc-ice", viewer, from: "controller", candidate: event.candidate.toJSON() }).catch(() => {}); };
      let receivedStream: MediaStream | null = null;
      const connected = () => {
        if (alive && pc === current && receivedStream && current.connectionState === "connected") {
          setRemote(receivedStream); setError(""); setMode("video");
        }
      };
      current.ontrack = event => { receivedStream = event.streams[0] ?? new MediaStream([event.track]); connected(); };
      current.onconnectionstatechange = () => {
        if (!alive || pc !== current) return;
        connected();
        if (["failed", "disconnected", "closed"].includes(current.connectionState)) {
          closePeer(); setRemote(null); setMode("image");
          setError("映像の接続が途切れたため、画像プレビューで確認します。");
        }
      };
      try {
        await current.setRemoteDescription(description);
        if (!alive || pc !== current) return;
        for (const candidate of ice) await current.addIceCandidate(candidate); ice = [];
        await current.setLocalDescription(await current.createAnswer());
        if (alive && pc === current) await channel!.send({ type: "rtc-answer", viewer, description: current.localDescription!.toJSON() });
      } catch (error) {
        // An obsolete offer must never close a newer, successful connection.
        if (alive && pc === current) { closePeer(); setRemote(null); setMode("image"); setError(err(error)); }
      }
    }
    const off = channel.on(message => {
      if (message.type === "frame" && typeof message.jpeg === "string" && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(message.jpeg) && message.jpeg.length < 200000 && typeof message.capturedAt === "string" && Number.isFinite(Date.parse(message.capturedAt))) {
        setFrame({ jpeg: message.jpeg, at: message.capturedAt, output: String(message.outputId ?? "primary") });
        setLastResponse(Date.now()); setNow(Date.now()); setError("");
      }
      if (message.type === "preview-status" && typeof message.checkedAt === "string" && Number.isFinite(Date.parse(message.checkedAt))) {
        setLastResponse(Date.now()); setNow(Date.now()); setError("");
      }
      if (message.type === "rtc-offer" && message.viewer === viewer && message.description) void accept(message.description as RTCSessionDescriptionInit).catch(error => { if (alive) setError(err(error)); });
      if (message.type === "rtc-ice" && message.viewer === viewer && message.from === "signage" && message.candidate) {
        if (pc?.remoteDescription) void pc.addIceCandidate(message.candidate as RTCIceCandidateInit).catch(() => {});
        else ice = [...ice, message.candidate as RTCIceCandidateInit].slice(-64);
      }
      if (message.type === "rtc-ready") watch();
      if (message.type === "rtc-ended") { closePeer(); setRemote(null); mode = "image"; watch(); }
    });
    watch(); const timer = window.setInterval(watch, PREVIEW_WATCH_INTERVAL_MS);
    return () => { alive = false; off(); window.clearInterval(timer); closePeer(); void channel.send({ type: "unwatch", viewer }).catch(() => {}); };
  }, [channel, online, visible]);
  const stale = !!frame && now - lastResponse > PREVIEW_WATCH_TTL_MS;
  return <section className="cloud-preview" aria-label="Signageのライブ画面" data-preview-source={remote && online ? "video" : frame ? "image" : "settings"}>
    <header><h2>Signageのライブ画面</h2><span>{!visible ? "画面確認を一時停止中" : remote && online ? "映像で接続中" : frame && online && !stale ? "画像を確認中（変化時に更新）" : "画面の応答を待っています"}</span></header>
    <div className="cloud-preview-stage">{remote && online ? <video ref={video} autoPlay playsInline muted aria-label="Signageの共有映像" /> : frame ? <img src={frame.jpeg} alt={`Signageが送信した画面（${frame.output}）`} style={{ opacity: stale || !online ? .45 : 1 }} /> : fallback ?? <p>この画面を表示している間、Signageの表示を約5秒間隔で確認し、変化があれば画像を更新します。<br />Signage側で「映像で画面を共有」を選ぶと、共有映像に切り替わります。</p>}</div>
    <footer>{frame && <>画像取得: {new Date(frame.at).toLocaleTimeString("ja-JP")} · 出力: {frame.output}{stale || !online ? " · 接続が切れています（最終画像）" : ""}<br /></>}
      {error || "画像はSignageのブラウザーで描画した内容です。映像共有では、共有するSignageタブを選択してください。"}</footer>
  </section>;
}
