import type { CSSProperties } from "react";
import type { DisplaySettings, SignagePart } from "../../shared/display-settings";
import type { OdptData } from "./types";
import { DepartureBoard } from "./DepartureBoard";
import { RichTicker } from "./RichTicker";
import { MediaDisplay } from "./MediaDisplay";
import { displayPages } from "./departures";
import { FittedDepartureBoard } from "./FittedDepartureBoard";
import { DesignedShape, DesignedText, partMediaStyle } from "./PartVisuals";

export function partPosition(part: SignagePart): CSSProperties {
  return { left: `${part.x}%`, top: `${part.y}%`, width: `${part.width}%`, height: `${part.height}%`, transform: part.rotation ? `rotate(${part.rotation}deg)` : undefined, opacity: part.opacity ?? 1 };
}

/** The editor and the physical display render the same parts. */
export function SignagePartContent({ part, settings, data, now, showEnglish = false, pageRoutes }: {
  part: SignagePart; settings: DisplaySettings; data: OdptData | null; now: Date; showEnglish?: boolean;
  pageRoutes?: DisplaySettings["selectedRoutes"];
}) {
  if (part.kind === "shape") return <DesignedShape part={part} />;
  if (part.kind === "text" || part.kind === "clock") return <DesignedText part={part}
    text={part.kind === "clock" ? now.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" }) : part.text || ""}
    media={settings.media?.find(item => item.id === part.mediaId)} customFontUrl={settings.appearance?.customFont?.url} />;
  if (part.kind === "ticker") return <RichTicker text={settings.tickerText} ticker={settings.ticker} />;
  if (part.kind === "media") {
    const media = settings.media?.filter(item => !part.mediaId || item.id === part.mediaId) ?? [];
    return media.length ? <div className="part-media-crop" style={partMediaStyle(part)}><MediaDisplay media={media} transition={settings.transition} /></div> : <p className="part-placeholder">画像・動画メニューからコンテンツを追加してください</p>;
  }
  const routes = part.routeIndex === undefined ? pageRoutes ?? displayPages(settings.selectedRoutes, settings.directionDisplayMode)[0] ?? [] : settings.selectedRoutes.slice(part.routeIndex, part.routeIndex + 1);
  if (!routes.length) return <section className="odpt-empty part-empty"><span>CONTROLLER</span><h2>表示する路線を追加してください</h2><p>路線・駅・方面を選択すると、ここに時刻表を表示します。</p></section>;
  if (!data || data.source === "unavailable") return <section className="odpt-empty part-empty"><span>ODPT</span><h2>データ接続中</h2><p>{data?.error ?? "駅時刻表を取得しています。"}</p></section>;
  return <div className={`departure-pages layout-departure-pages${routes.length > 1 ? " combined" : ""}`} data-page-transition={settings.transition ?? "fade"} style={{ gridTemplateRows: `repeat(${routes.length}, minmax(0, 1fr))` }}>{routes.map(selected => <FittedDepartureBoard key={`${selected.railway}|${selected.station}|${selected.direction}`}><DepartureBoard
    selected={selected} tables={data?.timetables ?? []} now={now} showEnglish={showEnglish} fallbackMode={settings.directionDisplayMode}
    travel={settings.travel} departureAnimation={settings.departureAnimation} fieldText={part.fieldText} fieldStyles={part.fieldStyles} /></FittedDepartureBoard>)}</div>;
}
