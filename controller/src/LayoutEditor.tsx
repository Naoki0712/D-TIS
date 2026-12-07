import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { DisplaySettings, MediaItem, PartTextStyle, SignagePart, SignageLayout, BoardTextField } from "../../shared/display-settings";
import { boardTextNames, defaultTextStyle, effectiveLayout, fitPart, initialLayout, partNames, snap } from "../../shared/signage-layout";
import { SignagePartContent, partPosition } from "../../signage/src/SignageParts";
import { displayPages, japanTime } from "../../signage/src/departures";
import type { OdptData } from "../../signage/src/types";
import { useDisplayFont } from "../../shared/fonts";
import { assetUrl } from "../../shared/content-settings";
import { uploadAsset, useAssetUrl } from "../../shared/media-storage";
import { sitePath } from "../../shared/app-urls";
import { TickerEditor } from "./TickerEditor";
import { SignageScreen } from "../../signage/src/SignageScreen";
import "../../shared/signage-layout.css";
import "../../signage/src/styles.css";
import "../../signage/src/studio.css";
import "./editor.css";

type Library = "presets" | "text" | "media" | "shapes" | "map" | "news" | "quick" | "layers";
type PartInput = Partial<SignagePart> & Pick<SignagePart, "kind">;
const libraries: { id: Library; label: string; icon: string }[] = [
  { id: "presets", label: "プリセット", icon: "preset" }, { id: "text", label: "テキスト", icon: "text" },
  { id: "media", label: "画像・動画", icon: "media" }, { id: "shapes", label: "図形", icon: "shapes" },
  { id: "map", label: "マップ", icon: "map" }, { id: "news", label: "ニュース", icon: "news" },
];
const shapeNames = { rectangle: "四角形", rounded: "角丸四角形", ellipse: "楕円", triangle: "三角形", diamond: "ひし形", star: "星", hexagon: "六角形", line: "直線", arrow: "矢印" } as const;
const textNames = { plain: "通常のテキスト", screen: "スクリーンテキスト", curved: "湾曲テキスト", mask: "クリッピングマスクテキスト" } as const;
const bounded = (value: string, min: number, max: number) => Math.max(min, Math.min(max, Number(value) || 0));

function ToolIcon({ name }: { name: string }) {
  const paths: Record<string, ReactNode> = {
    preset: <><rect x="3" y="4" width="22" height="20" rx="1" /><path d="M3 10h22M19 10v14" /></>,
    text: <><path d="M3 5h15M10.5 5v19M17 13h10M22 13v11" /></>,
    media: <><rect x="2" y="4" width="16" height="20" /><path d="m3 21 5-6 4 4 3-3 3 4M22 4h5v20h-5M8 9h.1" /><path d="m22 10 4 4-4 4z" /></>,
    shapes: <><circle cx="7" cy="8" r="4" /><path d="m21 3 5 9H16zM3 18h8v8H3zM17 18h9v8h-9z" /></>,
    map: <><path d="m3 6 7-3 8 3 7-3v20l-7 3-8-3-7 3zM10 3v20M18 6v20" /></>,
    news: <><path d="M3 5h22v21H3zM3 11h22M7 1v7M13 1v7M19 1v7M7 16h14M7 21h14" /></>,
    quick: <><path d="m11 3 6 0 1 4 4 2 4-1 3 5-3 3v4l3 3-3 5-4-1-4 2-1 4h-6l-1-4-4-2-4 1-3-5 3-3v-4l-3-3 3-5 4 1 4-2z" transform="translate(1 -2) scale(.85)" /><circle cx="14" cy="14" r="4" /></>,
    layers: <><path d="m2 9 12-6 12 6-12 6zM2 15l12 6 12-6M2 21l12 6 12-6" /></>,
  };
  return <svg viewBox="0 0 28 28" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name] ?? paths.preset}</svg>;
}

function MediaThumb({ item }: { item: MediaItem }) {
  const { url } = useAssetUrl(item.url);
  return <span className="editor-media-thumb">{url ? item.kind === "video" ? <video src={url} muted preload="metadata" /> : <img src={url} alt="" /> : <ToolIcon name="media" />}<span>{item.kind === "video" ? "動画" : "画像"}</span></span>;
}

export function LayoutEditor({ settings, data, disabled, onChange, quickSettings, onUploadBusyChange }: {
  settings: DisplaySettings; data: OdptData | null; disabled: boolean; onChange(settings: DisplaySettings): void; quickSettings?: ReactNode; onUploadBusyChange?(busy: boolean): void;
}) {
  const layout = effectiveLayout(settings);
  const [selectedId, setSelectedId] = useState("");
  const [selectedField, setSelectedField] = useState<BoardTextField | null>(null);
  const [fieldDefault, setFieldDefault] = useState(defaultTextStyle);
  const [grid, setGrid] = useState(false);
  const [previewMedia, setPreviewMedia] = useState(false);
  const [library, setLibrary] = useState<Library | null>(null);
  const [previewPageIndex, setPreviewPageIndex] = useState(0);
  const [mediaUrl, setMediaUrl] = useState("");
  const [mediaKind, setMediaKind] = useState<"image" | "video">("image");
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState("");
  const panelId = useId();
  const previewPages = displayPages(settings.selectedRoutes, settings.directionDisplayMode);
  const previewPage = Math.min(previewPageIndex, Math.max(0, previewPages.length - 1));
  const [historyVersion, setHistoryVersion] = useState(0);
  const history = useRef<{ past: SignageLayout[]; future: SignageLayout[] }>({ past: [], future: [] });
  const latest = useRef({ settings, layout, onChange, disabled }); latest.current = { settings, layout, onChange, disabled };
  const alive = useRef(true);
  const canvas = useRef<HTMLDivElement>(null);
  const dragging = useRef<{ part: SignagePart; layout: SignageLayout; x: number; y: number; width: number; height: number; resize: boolean; moved: boolean } | null>(null);
  const selected = layout.parts.find(p => p.id === selectedId);
  const textStyle = selectedField ? { ...fieldDefault, ...selected?.fieldStyles?.[selectedField] } : { ...defaultTextStyle, ...selected?.style };
  const fontStyle = useDisplayFont(settings.appearance);
  const locked = disabled || uploading;
  const basicTextFlow = selected?.kind !== "text" || !["curved", "screen"].includes(selected.textVariant ?? "plain");
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { onUploadBusyChange?.(uploading); return () => onUploadBusyChange?.(false); }, [uploading, onUploadBusyChange]);
  useEffect(() => {
    const dismiss = (event: KeyboardEvent) => { if (event.key === "Escape" && !(event.target as HTMLElement).closest("dialog[open]")) { setLibrary(null); setSelectedId(""); } };
    document.addEventListener("keydown", dismiss); return () => document.removeEventListener("keydown", dismiss);
  }, []);
  function commitSettings(next: DisplaySettings, remember = true) {
    if (latest.current.disabled) return;
    if (remember) { history.current.past.push(latest.current.layout); history.current.past = history.current.past.slice(-100); history.current.future = []; }
    latest.current.onChange(next); setHistoryVersion(v => v + 1);
  }
  function commit(parts: SignagePart[], remember = true) { commitSettings({ ...latest.current.settings, layout: { parts } }, remember); }
  function patch(patch: Partial<SignagePart>) { commit(latest.current.layout.parts.map(p => p.id === selectedId ? fitPart({ ...p, ...patch }) : p)); }
  function style(patchStyle: Partial<PartTextStyle>) {
    const next = { ...textStyle, ...patchStyle }; if (next.font === "mincho") next.weight = 400;
    patch(selectedField ? { fieldStyles: { ...selected?.fieldStyles, [selectedField]: next } } : { style: next });
  }
  function append(inputs: PartInput[], nextSettings = latest.current.settings) {
    const parts = latest.current.layout.parts;
    if (latest.current.disabled || parts.length + inputs.length > 50) { setNotice("パーツは50個まで配置できます。"); return false; }
    const additions = inputs.map(input => fitPart({ x: 8, y: 8, width: 40, height: 24, ...input, id: crypto.randomUUID() }));
    commitSettings({ ...nextSettings, layout: { parts: [...parts, ...additions] } });
    setSelectedId(additions.at(-1)!.id); setSelectedField(null); setLibrary(null);
    if (additions.some(p => p.kind === "media")) setPreviewMedia(true);
    return true;
  }
  function addText(variant: NonNullable<SignagePart["textVariant"]>) {
    append([{ kind: "text", textVariant: variant, text: variant === "screen" ? "スクリーンに流れるお知らせを入力" : variant === "curved" ? "WELCOME TO D-TIS" : variant === "mask" ? "HELLO" : "テキストを入力", width: variant === "screen" ? 80 : 46, height: variant === "curved" ? 38 : 26,
      style: { ...defaultTextStyle, fontSize: variant === "mask" ? 160 : 64, align: variant === "curved" || variant === "mask" ? "center" : "left" },
      ...(variant === "curved" ? { curve: 70 } : {}), ...(variant === "screen" ? { scrollSpeed: 50 } : {}), ...(variant === "mask" ? { mediaId: settings.media?.[0]?.id } : {}) }]);
  }
  function placeMedia(item: MediaItem) { append([{ kind: "media", mediaId: item.id, width: 48, height: 52, mediaFit: "cover", crop: { x: 50, y: 50, zoom: 1 } }]); }
  function addMedia(url: string, kind: "image" | "video", alt: string) {
    if (!assetUrl(url)) { setNotice("HTTPSの画像・動画ファイルURLを入力してください。"); return; }
    const current = latest.current.settings;
    if (latest.current.layout.parts.length >= 50) { setNotice("パーツは50個まで配置できます。"); return; }
    if ((current.media?.length ?? 0) >= 20) { setNotice("画像・動画は20件まで追加できます。"); return; }
    const item = { id: crypto.randomUUID(), url, kind, alt, durationSeconds: 15 };
    if (!append([{ kind: "media", mediaId: item.id, width: 48, height: 52, mediaFit: "cover", crop: { x: 50, y: 50, zoom: 1 } }], { ...current, media: [...current.media ?? [], item] })) return;
    setMediaUrl(""); setNotice("画像・動画を配置しました。保存するとSignageに反映されます。");
  }
  async function addFile(file: File | undefined, kind: "image" | "video") {
    if (!file || locked || latest.current.layout.parts.length >= 50 || (latest.current.settings.media?.length ?? 0) >= 20) return; setUploading(true); setNotice("アップロードしています…");
    try { const url = await uploadAsset(file, kind); if (alive.current && !latest.current.disabled) addMedia(url, kind, file.name.slice(0, 200)); }
    catch (error) { if (alive.current) setNotice(error instanceof Error ? error.message : "アップロードできませんでした。"); }
    finally { if (alive.current) setUploading(false); }
  }
  function undo(redo = false) {
    if (disabled) return;
    const source = redo ? history.current.future : history.current.past, target = redo ? history.current.past : history.current.future;
    const next = source.pop(); if (!next) return; target.push(latest.current.layout); commitSettings({ ...latest.current.settings, layout: next }, false); setSelectedId("");
  }
  function togglePanel(next: Library) { setLibrary(value => value === next ? null : next); setSelectedId(""); }
  function selectPart(part: SignagePart) { setSelectedId(part.id); setSelectedField(null); setLibrary(null); if (part.kind === "media") setPreviewMedia(true); if (part.kind === "departures") setPreviewMedia(false); }
  function start(event: PointerEvent<HTMLDivElement>, part: SignagePart, resize = false) {
    if (disabled || event.button !== 0) return;
    event.stopPropagation(); event.preventDefault(); setSelectedId(part.id); setLibrary(null); event.currentTarget.focus({ preventScroll: true });
    if (!resize) {
      const target = (event.target as HTMLElement).closest<HTMLElement>("[data-edit-field]");
      setSelectedField(target?.dataset.editField as BoardTextField || null);
      if (target) {
        const computed = getComputedStyle(target), rgb = computed.color.match(/\d+/g);
        const designWidth = target.closest<HTMLElement>(".layout-board-design")?.clientWidth || event.currentTarget.getBoundingClientRect().width;
        setFieldDefault({ ...defaultTextStyle, fontSize: Math.max(12, Math.min(240, Math.round(parseFloat(computed.fontSize) * 1600 / designWidth))), color: rgb ? `#${rgb.slice(0, 3).map(n => Number(n).toString(16).padStart(2, "0")).join("")}` : "#ffffff", weight: Number(computed.fontWeight) >= 600 ? 700 : 400 });
      }
    }
    const bounds = canvas.current!.getBoundingClientRect();
    dragging.current = { part, layout: latest.current.layout, x: event.clientX, y: event.clientY, width: bounds.width, height: bounds.height, resize, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const drag = dragging.current; if (!drag || disabled) return;
    const dx = (event.clientX - drag.x) / drag.width * 100, dy = (event.clientY - drag.y) / drag.height * 100;
    if (Math.abs(dx) + Math.abs(dy) < .2 && !drag.moved) return;
    drag.moved = true;
    const adjust = grid ? snap : (value: number) => Math.round(value * 10) / 10;
    const part = fitPart({ ...drag.part, ...(drag.resize ? { width: adjust(drag.part.width + dx), height: adjust(drag.part.height + dy) } : { x: adjust(drag.part.x + dx), y: adjust(drag.part.y + dy) }) });
    commit(latest.current.layout.parts.map(p => p.id === part.id ? part : p), false);
  }
  function finish() { const drag = dragging.current; if (drag?.moved) { history.current.past.push(drag.layout); history.current.past = history.current.past.slice(-100); history.current.future = []; setHistoryVersion(v => v + 1); } dragging.current = null; }
  const card = (title: string, description: string, content: ReactNode, action: () => void) => <button type="button" className="editor-library-card" disabled={locked || layout.parts.length >= 50} onClick={action}><span className="editor-card-preview">{content}</span><strong>{title}</strong><small>{description}</small></button>;
  const mediaOptions = <><option value="">{selected?.kind === "text" ? "画像・動画を選択" : "すべて順番に表示"}</option>{settings.media?.map(item => <option value={item.id} key={item.id}>{item.alt || (item.kind === "image" ? "画像" : "動画")}</option>)}</>;
  return <section className="layout-editor content-studio" aria-label="Signageレイアウトエディター" data-history={historyVersion}>
    <div className="editor-utility-bar" aria-label="キャンバスの操作">
      <div className="layout-history"><button type="button" title="元に戻す" aria-label="元に戻す" disabled={disabled || !history.current.past.length} onClick={() => undo()}>↶</button><button type="button" title="やり直す" aria-label="やり直す" disabled={disabled || !history.current.future.length} onClick={() => undo(true)}>↷</button></div>
      <button type="button" aria-expanded={library === "layers"} onClick={() => togglePanel("layers")}><ToolIcon name="layers" /><span>レイヤー</span></button><label className="studio-check"><input type="checkbox" checked={grid} onChange={e => setGrid(e.target.checked)} />グリッド</label><span className="editor-canvas-ratio">16:9</span>
      {settings.mediaLayout === "alternating" && !!settings.media?.length && <label className="layout-preview-page">表示内容<select aria-label="プレビューの表示内容" value={previewMedia ? "media" : "departures"} onChange={e => setPreviewMedia(e.target.value === "media")}><option value="departures">交通案内</option><option value="media">画像・動画</option></select></label>}
      {previewPages.length > 1 && <label className="layout-preview-page">表示ページ<select aria-label="編集する表示ページ" value={previewPage} onChange={e => { setPreviewPageIndex(Number(e.target.value)); setSelectedId(""); setSelectedField(null); }}>{previewPages.map((routes, index) => <option key={index} value={index}>{index + 1} / {previewPages.length} · {routes.map(route => data?.timetables.find(t => t.railway === route.railway && t.station === route.station && t.direction === route.direction)?.directionName || route.direction.split(".").at(-1)).join("・")}</option>)}</select></label>}
    </div>
    <div className="layout-workspace" onPointerDown={e => { if (!(e.target as HTMLElement).closest(".editor-part")) { setSelectedId(""); setLibrary(null); } }}><SignageScreen settings={settings} data={data} now={japanTime(new Date())} pageRoutes={previewPages[previewPage] ?? []} editing grid={grid} stageRef={canvas} style={fontStyle}>
      {layout.parts.map(part => <div key={part.id} className={`signage-layout-part editor-part${selectedId === part.id ? " is-selected" : ""}`} style={partPosition(part)} role="button" tabIndex={0} aria-label={`${partNames[part.kind]}パーツ ${part.id}`} aria-pressed={selectedId === part.id}
        hidden={settings.mediaLayout === "alternating" && !!settings.media?.length && (part.kind === "media" ? !previewMedia : part.kind === "departures" && previewMedia)}
        onFocus={() => { setSelectedId(part.id); setLibrary(null); }} onPointerDown={e => start(e, part)} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
        onKeyDown={e => {
          if (disabled) return;
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(e.shiftKey); return; }
          if (["Delete", "Backspace"].includes(e.key)) { e.preventDefault(); commit(layout.parts.filter(p => p.id !== part.id)); setSelectedId(""); }
          const offset = e.shiftKey ? 10 : grid ? 2 : 1;
          if (e.key.startsWith("Arrow")) { e.preventDefault(); commit(layout.parts.map(p => p.id === part.id ? fitPart({ ...p, x: p.x + (e.key === "ArrowLeft" ? -offset : e.key === "ArrowRight" ? offset : 0), y: p.y + (e.key === "ArrowUp" ? -offset : e.key === "ArrowDown" ? offset : 0) }) : p)); }
        }}><div className="editor-part-content"><SignagePartContent part={part} settings={settings} data={data} now={japanTime(new Date())} pageRoutes={previewPages[previewPage]} /></div>{selectedId === part.id && !disabled && <div className="part-resize" role="button" aria-label="パーツの大きさを変更" onPointerDown={e => start(e, part, true)} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} />}</div>)}
    </SignageScreen></div>
    {selected && <aside className="part-popover editor-inspector" role="region" aria-label="選択したパーツの編集"><header><div><small>EDIT CONTENT</small><strong>{selectedField ? boardTextNames[selectedField] : selected.kind === "text" ? textNames[selected.textVariant ?? "plain"] : partNames[selected.kind]}</strong></div><button type="button" aria-label="パーツの選択を解除" onClick={() => setSelectedId("")}>×</button></header><fieldset disabled={disabled} className="editor-inspector-fields">
      {selected.kind === "text" && <><label className="part-text-input">テキスト<textarea aria-label="テキスト" maxLength={2000} value={selected.text ?? ""} onChange={e => patch({ text: e.target.value })} /></label><label>テキストの種類<select value={selected.textVariant ?? "plain"} onChange={e => patch({ textVariant: e.target.value as SignagePart["textVariant"] })}>{Object.entries(textNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></>}
      {(selected.kind === "text" || selected.kind === "clock" || selectedField) && <div className="part-toolbar" role="toolbar" aria-label="パーツの書式">
        <label className="editor-full-width">書体<select value={textStyle.font} onChange={e => style({ font: e.target.value as PartTextStyle["font"] })}><option value="gothic">BIZ UDPゴシック</option><option value="mincho">BIZ UDP明朝</option>{settings.appearance?.customFont && <option value="custom">{settings.appearance.customFont.family}</option>}</select></label><label>文字サイズ<input type="number" min={12} max={240} value={textStyle.fontSize} onChange={e => style({ fontSize: bounded(e.target.value, 12, 240) })} /></label><label>文字色<input type="color" value={textStyle.color} onChange={e => style({ color: e.target.value })} /></label>
        <div className="editor-format-buttons editor-full-width"><button type="button" aria-label="太字" aria-pressed={textStyle.weight === 700} disabled={disabled || textStyle.font === "mincho"} onClick={() => style({ weight: textStyle.weight === 700 ? 400 : 700 })}><b>B</b></button><button type="button" aria-label="斜体" aria-pressed={textStyle.italic} onClick={() => style({ italic: !textStyle.italic })}><i>I</i></button><button type="button" aria-label="下線" aria-pressed={textStyle.underline} onClick={() => style({ underline: !textStyle.underline })}><u>U</u></button><label className="studio-check"><input type="checkbox" checked={textStyle.blink} onChange={e => style({ blink: e.target.checked })} />点滅</label></div>
        {selected.textVariant !== "curved" && selected.textVariant !== "screen" && <label>文字揃え<select value={textStyle.align} onChange={e => style({ align: e.target.value as PartTextStyle["align"] })}><option value="left">左揃え</option><option value="center">中央揃え</option><option value="right">右揃え</option></select></label>}
        {!selectedField && selected.textVariant !== "curved" && <label>文字の方向<select value={textStyle.writingMode ?? "horizontal"} onChange={e => style({ writingMode: e.target.value as PartTextStyle["writingMode"] })}><option value="horizontal">横書き</option><option value="vertical">縦書き</option></select></label>}
        {!selectedField && selected.textVariant !== "curved" && selected.textVariant !== "screen" && <><label className="editor-full-width">文字が枠に収まらないとき<select value={textStyle.fit ?? "wrap"} onChange={e => style({ fit: e.target.value as PartTextStyle["fit"] })}><option value="wrap">文字数に応じて改行</option><option value="condense">長体（横幅を縮めて収める）</option><option value="flatten">平体（高さを縮めて収める）</option></select></label><label>行間<input type="number" min={.5} max={3} step={.1} value={textStyle.lineHeight ?? 1.3} onChange={e => style({ lineHeight: bounded(e.target.value, .5, 3) })} /></label></>}
        <label>文字間隔<input type="number" min={-10} max={50} step={.5} value={textStyle.letterSpacing ?? 0} onChange={e => style({ letterSpacing: bounded(e.target.value, -10, 50) })} /></label>
      </div>}
      {selected.kind === "text" && selected.textVariant === "curved" && <label>湾曲の角度（°）<input type="range" min={-180} max={180} value={selected.curve ?? 70} onChange={e => patch({ curve: Number(e.target.value) })} /><output>{selected.curve ?? 70}°</output></label>}{selected.kind === "text" && selected.textVariant === "screen" && <label>スクロール速度<input type="range" min={5} max={120} value={selected.scrollSpeed ?? 50} onChange={e => patch({ scrollSpeed: Number(e.target.value) })} /><output>{selected.scrollSpeed ?? 50} px / 秒</output></label>}
      {selected.kind === "departures" && selectedField && ["lineName", "lineSecondary", "directionName", "directionSecondary"].includes(selectedField) && <label className="part-text-input">表示テキスト<input maxLength={200} placeholder="空欄では交通データの表記を使用" value={selected.fieldText?.[selectedField] ?? ""} onChange={e => { const fieldText = { ...selected.fieldText }; if (e.target.value) fieldText[selectedField] = e.target.value; else delete fieldText[selectedField]; patch({ fieldText }); }} /></label>}
      {selected.kind === "departures" && <><p className="field-edit-help">画面内の路線名・時刻・行き先を選ぶと、それぞれの書式を編集できます。</p><label className="part-source">表示する発車案内<select value={selected.routeIndex ?? "auto"} onChange={e => patch({ routeIndex: e.target.value === "auto" ? undefined : Number(e.target.value) })}><option value="auto">登録した路線を自動で切り替え</option>{settings.selectedRoutes.map((route, index) => <option value={index} key={index}>{data?.timetables.find(t => t.railway === route.railway && t.station === route.station)?.railwayName || route.railway.split(".").at(-1)} / {route.direction.split(".").at(-1)}</option>)}</select></label></>}
      {(selected.kind === "media" || selected.kind === "text" && selected.textVariant === "mask") && <><label className="part-source">{selected.kind === "text" ? "文字の中に表示する画像・動画" : "表示する写真・動画"}<select value={selected.mediaId ?? ""} onChange={e => patch({ mediaId: e.target.value || undefined })}>{mediaOptions}</select></label>{!settings.media?.length && <button type="button" onClick={() => togglePanel("media")}>画像・動画を追加する</button>}<details className="editor-crop" open><summary>クロップ</summary><label>画像の収め方<select value={selected.mediaFit ?? "cover"} onChange={e => patch({ mediaFit: e.target.value as SignagePart["mediaFit"] })}><option value="cover">枠いっぱいにクロップ</option><option value="contain">全体を表示</option></select></label>{([["x", "左右の位置", 0, 100, 1], ["y", "上下の位置", 0, 100, 1], ["zoom", "拡大率", 1, 5, .05]] as const).map(([key, label, min, max, step]) => <label key={key}>{label}<input type="range" min={min} max={max} step={step} value={selected.crop?.[key] ?? (key === "zoom" ? 1 : 50)} onChange={e => patch({ crop: { x: 50, y: 50, zoom: 1, ...selected.crop, [key]: Number(e.target.value) } })} /><output>{selected.crop?.[key] ?? (key === "zoom" ? 1 : 50)}{key === "zoom" ? "倍" : "%"}</output></label>)}<button type="button" onClick={() => patch({ crop: { x: 50, y: 50, zoom: 1 } })}>クロップをリセット</button></details></>}
      {selected.kind === "shape" && <><label>図形<select value={selected.shape ?? "rectangle"} onChange={e => patch({ shape: e.target.value as SignagePart["shape"] })}>{Object.entries(shapeNames).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><div className="editor-two-columns">
        {selected.shape !== "line" && <><label>塗りの色<input type="color" value={selected.fill === "transparent" ? "#ffffff" : selected.fill ?? "#ffffff"} onChange={e => patch({ fill: e.target.value })} /></label><label className="studio-check editor-full-width"><input type="checkbox" checked={selected.fill === "transparent"} onChange={e => patch({ fill: e.target.checked ? "transparent" : "#ffffff" })} />塗りを透明にする</label></>}
        {selected.shape !== "arrow" && <><label>線の色<input type="color" value={selected.stroke === "transparent" ? "#ffffff" : selected.stroke ?? "#ffffff"} onChange={e => patch({ stroke: e.target.value })} /></label><label>線の太さ<input type="number" min={0} max={30} value={selected.strokeWidth ?? 0} onChange={e => patch({ strokeWidth: bounded(e.target.value, 0, 30) })} /></label></>}
      </div></>}
      {selected.kind === "ticker" && <details className="part-ticker-options"><summary>スクロール文の文字・点滅を編集</summary><TickerEditor settings={settings} disabled={disabled} onChange={onChange} /></details>}
      <details className="part-geometry"><summary>位置と大きさ</summary><div>{([["x", "左から"], ["y", "上から"], ["width", "幅"], ["height", "高さ"]] as const).map(([key, label]) => <label key={key}>{label}（%）<input type="number" min={key === "width" ? 8 : key === "height" ? 6 : 0} max={100} step={grid ? 2 : 1} value={selected[key]} onChange={e => patch({ [key]: Number(e.target.value) })} /></label>)}</div><label>回転（°）<input type="number" min={-360} max={360} value={selected.rotation ?? 0} onChange={e => patch({ rotation: bounded(e.target.value, -360, 360) })} /></label><label>不透明度<input type="range" min={0} max={1} step={.05} value={selected.opacity ?? 1} onChange={e => patch({ opacity: Number(e.target.value) })} /></label></details>
      <div className="editor-part-actions"><button type="button" disabled={disabled || layout.parts.length >= 50} onClick={() => append([{ ...selected, x: selected.x + 2, y: selected.y + 2 }])}>複製</button><button type="button" onClick={() => commit([...layout.parts.filter(p => p.id !== selected.id), selected])}>最前面へ</button><button type="button" onClick={() => commit([selected, ...layout.parts.filter(p => p.id !== selected.id)])}>最背面へ</button><button type="button" className="editor-delete" onClick={() => { commit(layout.parts.filter(p => p.id !== selected.id)); setSelectedId(""); }}>削除</button></div>
    </fieldset></aside>}
    {library && <aside id={panelId} className={`editor-library-popover library-${library}`} role="region" aria-label={library === "quick" ? "クイック設定" : library === "layers" ? "レイヤー" : `${libraries.find(item => item.id === library)?.label}を追加`}><header><div><small>{library === "quick" ? "QUICK SETTINGS" : library === "layers" ? "LAYERS" : "ADD CONTENT"}</small><h2>{library === "quick" ? "クイック設定" : library === "layers" ? "レイヤー" : libraries.find(item => item.id === library)?.label}</h2></div><button type="button" aria-label="編集メニューを閉じる" onClick={() => setLibrary(null)}>×</button></header><div className="editor-library-body">
      {library === "quick" && quickSettings}
      {library === "layers" && <><p>前面のパーツから順に表示しています。</p><ol className="part-layers">{[...layout.parts].reverse().map((part, index) => <li key={part.id}><button type="button" aria-pressed={selectedId === part.id} onClick={() => selectPart(part)}><span>{String(layout.parts.length - index).padStart(2, "0")}</span>{part.kind === "text" ? part.text?.slice(0, 28) || "テキスト" : partNames[part.kind]}</button></li>)}</ol><button type="button" disabled={disabled || !settings.layout} onClick={() => { commit(initialLayout(settings).parts); setSelectedId(""); }}>初期配置に戻す</button></>}
      {library === "presets" && <><p>選ぶだけですぐに使えるコンテンツ。配置後に自由に編集できます。</p><div className="editor-card-grid">
        {card("発車案内", "登録した路線の時刻表", <span className="preset-departures"><b>10:00</b> 各駅停車<br /><b>10:03</b> 急行</span>, () => append([{ kind: "departures", width: 80, height: 72 }]))}
        {card("デジタル時計", "現在の時刻を自動表示", <span className="preset-clock">09:43</span>, () => append([{ kind: "clock", width: 30, height: 18, style: { ...defaultTextStyle, fontSize: 96, align: "right" } }]))}
        {card("お知らせカード", "背景と見出しをまとめて配置", <span className="preset-notice">INFORMATION<br /><b>お知らせ</b></span>, () => append([{ kind: "shape", shape: "rounded", x: 8, y: 12, width: 66, height: 34, fill: "#ffffff" }, { kind: "text", text: "お知らせ\nここにご案内を入力してください", x: 12, y: 16, width: 58, height: 26, style: { ...defaultTextStyle, color: "#202020", fontSize: 48 } }]))}
        {card("方向案内", "矢印と行き先", <span className="preset-wayfinding">出口 <img src={sitePath("assets/arrow.svg")} alt="" /></span>, () => append([{ kind: "shape", shape: "arrow", x: 8, y: 12, width: 20, height: 24, fill: "#ffffff" }, { kind: "text", text: "出口 / EXIT", x: 30, y: 12, width: 56, height: 24, style: { ...defaultTextStyle, fontSize: 80 } }]))}
        {card("スクロール文", "画面全体のお知らせと連動", <span className="preset-ticker">← 本日もご利用いただき…</span>, () => append([{ kind: "ticker", x: 2, y: 84, width: 96, height: 12 }]))}
        {card("見出し", "大きな文字で伝える", <span className="preset-heading">ようこそ。</span>, () => append([{ kind: "text", text: "ようこそ。", width: 70, height: 28, style: { ...defaultTextStyle, fontSize: 120, align: "center" } }]))}
      </div></>}
      {library === "text" && <><p>文字の種類を選んで配置します。画像・動画を文字の中に表示することもできます。</p><div className="editor-card-grid">{card("通常のテキスト", "横書き・縦書き / 改行・長体・平体", <span className="preset-heading">Aa あ</span>, () => addText("plain"))}{card("スクリーンテキスト", "文字を画面内でスクロール", <span className="preset-ticker">← お知らせが流れます</span>, () => addText("screen"))}{card("湾曲テキスト", "カーブに沿って文字を配置", <span className="preset-curved">WELCOME</span>, () => addText("curved"))}{card("クリッピングマスク", "文字の中に画像・動画を表示", <span className="preset-mask">HELLO</span>, () => addText("mask"))}</div></>}
      {library === "media" && <><p>画像と動画をそれぞれ配置できます。配置後にクロップを調整してください。</p><fieldset disabled={locked || layout.parts.length >= 50 || (settings.media?.length ?? 0) >= 20} className="editor-media-upload"><label>画像をアップロード<input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" onChange={e => { void addFile(e.target.files?.[0], "image"); e.target.value = ""; }} /></label><label>動画をアップロード<input type="file" accept="video/mp4,video/webm,video/quicktime,.m4v" onChange={e => { void addFile(e.target.files?.[0], "video"); e.target.value = ""; }} /></label></fieldset><details className="editor-url-add"><summary>URLから追加</summary><fieldset disabled={locked}><label>メディアの種類<select value={mediaKind} onChange={e => setMediaKind(e.target.value as "image" | "video")}><option value="image">画像</option><option value="video">動画</option></select></label><label>画像・動画のURL<input type="url" value={mediaUrl} onChange={e => setMediaUrl(e.target.value)} placeholder="https://…/image.jpg" /></label><button type="button" disabled={!assetUrl(mediaUrl) || layout.parts.length >= 50 || (settings.media?.length ?? 0) >= 20} onClick={() => addMedia(mediaUrl, mediaKind, "追加した" + (mediaKind === "image" ? "画像" : "動画"))}>URLから配置する</button></fieldset></details><p className="editor-small-note">画像20MB / 動画50MBまで。動画は音声なしで再生します。</p><div className="editor-card-grid editor-media-grid">{settings.media?.map(item => <button type="button" key={item.id} className="editor-library-card" disabled={locked || layout.parts.length >= 50} onClick={() => placeMedia(item)}><MediaThumb item={item} /><strong>{item.alt || (item.kind === "image" ? "画像" : "動画")}</strong><small>クリックして配置</small></button>)}</div></>}
      {library === "shapes" && <><p>背景・区切り・案内に使える図形。色・線・回転を変更できます。</p><div className="editor-shape-grid">{Object.entries(shapeNames).map(([shape, label]) => <button type="button" disabled={locked || layout.parts.length >= 50} key={shape} onClick={() => append([{ kind: "shape", shape: shape as SignagePart["shape"], width: shape === "line" ? 60 : 28, height: shape === "line" ? 6 : 32, fill: "#ffffff", stroke: "#ffffff", strokeWidth: shape === "line" ? 4 : 0 }])}><span className={`editor-shape-preview shape-${shape}`}>{shape === "arrow" && <img src={sitePath("assets/arrow.svg")} alt="" />}</span><span>{label}</span></button>)}</div></>}
      {library === "map" && <><p>案内マップ用のパーツを配置します。文字や矢印を組み合わせて、施設内の道案内を作れます。</p><div className="editor-card-grid">{card("フロア案内", "案内板のベースを配置", <span className="preset-wayfinding">1F → 受付</span>, () => append([{ kind: "shape", shape: "rounded", x: 8, y: 8, width: 80, height: 60, fill: "#f0f0f0" }, { kind: "shape", shape: "line", x: 18, y: 36, width: 50, height: 6, fill: "#1c8f73", stroke: "#1c8f73", strokeWidth: 12 }, { kind: "text", text: "1F フロア案内\n現在地 → 受付", x: 14, y: 14, width: 68, height: 22, style: { ...defaultTextStyle, color: "#202020", fontSize: 56 } }]))}{card("行き先と距離", "矢印と距離の案内", <span className="preset-wayfinding">駅まで 5分 →</span>, () => append([{ kind: "text", text: "駅まで 徒歩5分", x: 8, y: 12, width: 64, height: 24, style: { ...defaultTextStyle, fontSize: 64 } }, { kind: "shape", shape: "arrow", x: 74, y: 12, width: 20, height: 24, fill: "#ffffff" }]))}</div></>}
      {library === "news" && <><p>編集できるお知らせのプリセットです。最新情報やイベント情報を入力して使えます。</p><div className="editor-card-grid">{card("ニュース見出し", "日付・見出し・本文を配置", <span className="preset-notice">NEWS<br /><b>まちのお知らせ</b></span>, () => append([{ kind: "shape", shape: "rectangle", x: 8, y: 8, width: 80, height: 60, fill: "#ffffff" }, { kind: "text", text: "NEWS / お知らせ\nここに見出しを入力\n\n本文を入力してください。", x: 12, y: 12, width: 72, height: 52, style: { ...defaultTextStyle, color: "#202020", fontSize: 48 } }]))}{card("速報テロップ", "独立した流れるテキスト", <span className="preset-ticker">← 最新のお知らせ</span>, () => append([{ kind: "text", textVariant: "screen", text: "最新のお知らせを入力してください", x: 2, y: 84, width: 96, height: 12, scrollSpeed: 50, style: { ...defaultTextStyle, fontSize: 56 } }]))}</div></>}
    </div></aside>}
    {notice && <p className="editor-notice" role="status">{notice}<button type="button" aria-label="通知を閉じる" onClick={() => setNotice("")}>×</button></p>}
    <div className="editor-bottom-controls"><button type="button" className="editor-quick-button" aria-expanded={library === "quick"} aria-controls={panelId} onClick={() => togglePanel("quick")}><ToolIcon name="quick" /><span>クイック設定</span></button><nav className="parts-palette editor-dock" aria-label="編集メニュー">{libraries.map(item => <button type="button" key={item.id} aria-expanded={library === item.id} aria-controls={panelId} onClick={() => togglePanel(item.id)}><ToolIcon name={item.icon} /><span>{item.label}</span></button>)}</nav></div>
  </section>;
}
