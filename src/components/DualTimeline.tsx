"use client";

import { useMemo, useState } from "react";
import type { RankedSource } from "@/lib/types";
import { formatDate } from "@/lib/format";
import { lensMeta } from "@/lib/lens-meta";

interface DualTimelineProps {
  sources: RankedSource[];
  query: string;
  focusedId: string | null;
  onFocus: (id: string | null) => void;
}

const MAP_W = 640;
const MAP_H = 300;

function project(lat: number, lon: number): { x: number; y: number } {
  return { x: ((lon + 180) / 360) * MAP_W, y: ((90 - lat) / 180) * MAP_H };
}

/** Schematic equirectangular map: enough to place points honestly, not a precise basemap. */
function WorldSchematic() {
  return (
    <g fill="none" stroke="#2a3854" strokeWidth="1">
      {[30, 60, 90, 120, 150].map((lon) => (
        <line key={`lon-${lon}`} x1={(lon / 360) * MAP_W} y1="0" x2={(lon / 360) * MAP_W} y2={MAP_H} opacity="0.5" />
      ))}
      {[-60, -30, 0, 30, 60].map((lat) => (
        <line key={`lat-${lat}`} x1="0" y1={((90 - lat) / 180) * MAP_H} x2={MAP_W} y2={((90 - lat) / 180) * MAP_H} opacity="0.5" />
      ))}
      <g fill="#101624" stroke="#2a3854">
        <path d="M70 84 L120 60 L188 66 L210 96 L196 130 L150 142 L110 126 L84 108 Z" />
        <path d="M180 156 L222 168 L236 210 L210 262 L184 250 L172 210 L160 186 Z" />
        <path d="M300 62 L356 54 L392 72 L380 96 L338 104 L312 94 Z" />
        <path d="M318 116 L372 120 L392 160 L362 208 L332 196 L310 158 Z" />
        <path d="M430 76 L520 60 L586 84 L598 128 L566 168 L504 176 L452 150 L428 116 Z" />
        <path d="M512 212 L552 204 L570 232 L548 254 L518 242 Z" />
      </g>
    </g>
  );
}

export function DualTimeline({ sources, query, focusedId, onFocus }: DualTimelineProps) {
  const [showMap, setShowMap] = useState(false);
  const dated = sources.filter((source) => source.publishedAt);
  const dates = dated
    .map((source) => new Date(source.publishedAt as string).getTime())
    .filter((value) => Number.isFinite(value));
  const min = dates.length ? Math.min(...dates) : 0;
  const max = dates.length ? Math.max(...dates) : 1;
  const span = Math.max(1, max - min);
  const located = sources.filter((source) => source.location?.lat !== undefined && source.location?.lon !== undefined);

  const positions = useMemo(() => {
    return new Map(
      dated.map((source) => {
        const time = new Date(source.publishedAt as string).getTime();
        // Slight vertical jitter avoids complete overlap without implying precision.
        const jitter = (parseInt(source.id.replace(/\D/g, ""), 10) % 5) * 9 - 18;
        return [source.id, { x: 3 + ((time - min) / span) * 94, y: 40 + jitter }];
      }),
    );
  }, [dated, min, span]);

  if (sources.length === 0) return null;

  return (
    <section className="panel overflow-hidden" aria-label="Dual timelines">
      <header className="flex flex-wrap items-center gap-3 border-b border-ink-800 px-4 py-2.5">
        <div>
          <h2 className="text-sm font-semibold text-paper">Research trail & publication date</h2>
          <p className="text-[11px] text-ink-500">Hover a dot to link both lanes. Dates are never invented: undated sources sit in the chevron lane.</p>
        </div>
        <button type="button" className={`btn ml-auto px-2.5 py-1 text-[11px] ${showMap ? "border-acid/60 text-acid" : ""}`} onClick={() => setShowMap((value) => !value)} aria-pressed={showMap}>
          {showMap ? "Date axis" : "Map locations"}
        </button>
      </header>

      {showMap ? (
        <div className="px-4 py-4">
          <svg viewBox={`0 0 ${MAP_W} ${MAP_H}`} className="h-auto w-full" role="img" aria-label="Schematic world map of publisher and event locations">
            <rect width={MAP_W} height={MAP_H} fill="#0c101a" />
            <WorldSchematic />
            {located.map((source) => {
              const { x, y } = project(source.location!.lat as number, source.location!.lon as number);
              const active = focusedId === source.id;
              return (
                <g key={source.id} onMouseEnter={() => onFocus(source.id)} onMouseLeave={() => onFocus(null)} className="cursor-pointer">
                  <circle cx={x} cy={y} r={active ? 8 : 5} fill={lensMeta(source.lens).color} opacity={active ? 1 : 0.72} stroke="#080b12" strokeWidth="1.5" />
                  <title>
                    {source.location!.label} — {source.location!.kind === "publisher" ? "publisher location (estimated)" : "event location"} — {source.title}
                  </title>
                </g>
              );
            })}
          </svg>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-ink-500">
            <span>Schematic map — positions come from page metadata or conservative extraction.</span>
            <span className="text-acid">{located.filter((s) => s.location!.kind === "event").length} event</span>
            <span className="text-ice">{located.filter((s) => s.location!.kind === "publisher").length} publisher (estimated)</span>
            <span>{sources.length - located.length} without a location</span>
          </div>
        </div>
      ) : (
        <div className="scroll-thin overflow-x-auto px-4 py-3">
          <div className="relative min-w-[760px]">
            <div className="mb-1 flex items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-ink-500">
              <span className="w-28 shrink-0">Lane A — trail</span>
              <span className="truncate">query “{query}” · discovery order</span>
            </div>
            <div className="timeline-lane relative h-14 rounded-lg border border-ink-800 bg-ink-950/40">
              {sources.map((source, index) => {
                const left = sources.length === 1 ? 50 : 3 + (index / (sources.length - 1)) * 94;
                const active = focusedId === source.id;
                return (
                  <button
                    key={`a-${source.id}`}
                    type="button"
                    className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                    style={{ left: `${left}%` }}
                    onMouseEnter={() => onFocus(source.id)}
                    onMouseLeave={() => onFocus(null)}
                    onFocus={() => onFocus(source.id)}
                    onBlur={() => onFocus(null)}
                    onClick={() => onFocus(active ? null : source.id)}
                    title={`${source.id} — ${source.title}`}
                    aria-label={`Trail position ${index + 1}: ${source.title}`}
                  >
                    <span className="block rounded-full border-2 border-ink-950" style={{ width: active ? 16 : 10, height: active ? 16 : 10, backgroundColor: lensMeta(source.lens).color }} />
                  </button>
                );
              })}
            </div>

            <div className="mb-1 mt-3 flex items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-ink-500">
              <span className="w-28 shrink-0">Lane B — published</span>
              <span>{dates.length ? `${formatDate(new Date(min).toISOString())} → ${formatDate(new Date(max).toISOString())}` : "no dated sources"}</span>
            </div>
            <div className="timeline-lane relative h-20 rounded-lg border border-ink-800 bg-ink-950/40">
              {dated.length === 0 && <span className="absolute inset-0 grid place-items-center text-[11px] text-ink-500">Every source lacks a trustworthy date.</span>}
              {dated.map((source) => {
                const position = positions.get(source.id);
                if (!position) return null;
                const active = focusedId === source.id;
                return (
                  <button
                    key={`b-${source.id}`}
                    type="button"
                    className="absolute -translate-x-1/2"
                    style={{ left: `${position.x}%`, top: position.y }}
                    onMouseEnter={() => onFocus(source.id)}
                    onMouseLeave={() => onFocus(null)}
                    onFocus={() => onFocus(source.id)}
                    onBlur={() => onFocus(null)}
                    onClick={() => onFocus(active ? null : source.id)}
                    title={`${formatDate(source.publishedAt)} — ${source.title} (${source.dateConfidence})`}
                    aria-label={`Published ${formatDate(source.publishedAt)}: ${source.title}`}
                  >
                    <span
                      className="block rounded-sm rotate-45 border border-ink-950"
                      style={{
                        width: active ? 14 : 9,
                        height: active ? 14 : 9,
                        backgroundColor: source.dateConfidence === "metadata-derived" ? lensMeta(source.lens).color : "#ffb454",
                        opacity: source.dateConfidence === "unknown" ? 0.5 : 1,
                      }}
                    />
                  </button>
                );
              })}
              {sources.filter((source) => !source.publishedAt).length > 0 && (
                <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-1" title="Sources with no date exposed">
                  <span className="text-[10px] text-ink-500">undated</span>
                  <span className="text-ink-500">›</span>
                </div>
              )}
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px] text-ink-500">
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-ice" /> discovery</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rotate-45 bg-acid" /> metadata date</span>
              <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rotate-45 bg-ember" /> model-extracted date (verify)</span>
              <span className="ml-auto">{located.length} of {sources.length} have a known location</span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
