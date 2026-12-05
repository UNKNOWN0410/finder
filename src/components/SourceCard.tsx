"use client";

import { useState } from "react";
import type { RankedSource } from "@/lib/types";
import { confidenceLabel, formatDate, hostOf, relativeAge } from "@/lib/format";
import { lensMeta } from "@/lib/lens-meta";

interface SourceCardProps {
  source: RankedSource;
  index: number;
  selected?: boolean;
  onCompare?: (source: RankedSource) => void;
  onSave?: (source: RankedSource) => void;
  onBoard?: (source: RankedSource) => void;
  saving?: boolean;
}

function ScoreDial({ score, color }: { score: number; color: string }) {
  const radius = 18;
  const circumference = 2 * Math.PI * radius;
  const filled = (Math.max(0, Math.min(100, score)) / 100) * circumference;
  return (
    <div className="relative grid h-12 w-12 shrink-0 place-items-center" title={`Trust score ${score.toFixed(1)}/100`}>
      <svg viewBox="0 0 44 44" className="h-12 w-12 -rotate-90" aria-hidden="true">
        <circle cx="22" cy="22" r={radius} fill="none" stroke="#1e2940" strokeWidth="3.5" />
        <circle
          cx="22"
          cy="22"
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeDasharray={`${filled} ${circumference - filled}`}
        />
      </svg>
      <span className="absolute font-mono text-[11px] font-semibold text-paper">{Math.round(score)}</span>
    </div>
  );
}

export function SourceCard({ source, index, selected, onCompare, onSave, onBoard, saving }: SourceCardProps) {
  const [showWhy, setShowWhy] = useState(false);
  const lens = lensMeta(source.lens);
  const rank = source.rank;

  return (
    <article
      className={`panel group relative overflow-hidden p-4 transition-colors ${selected ? "border-acid/60" : "hover:border-ink-600"}`}
      style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}
    >
      <div className="absolute inset-y-0 left-0 w-[3px]" style={{ backgroundColor: lens.color }} aria-hidden="true" />
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <span
              className="rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
              style={{ borderColor: `${lens.color}55`, color: lens.color, backgroundColor: `${lens.color}12` }}
            >
              {lens.name}
            </span>
            <span className="chip border-ink-700 px-2 py-0.5 text-[10px] uppercase">{source.dataType}</span>
            <span className="font-mono text-[10px] text-ink-500">{source.id}</span>
            <span className="ml-auto text-[10px] text-ink-500">{hostOf(source.url)}</span>
          </div>
          <h3 className="text-[15px] font-semibold leading-snug text-paper">
            <a
              href={source.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="underline decoration-ink-700 decoration-1 underline-offset-2 hover:decoration-acid"
            >
              {source.title}
            </a>
          </h3>
          <p className="mt-1 line-clamp-3 text-[13px] leading-relaxed text-mute">{source.snippet}</p>
          {source.dataType === "image" &&
            typeof source.meta?.preview === "string" &&
            source.meta.preview.startsWith("https://images.unsplash.com/") && (
              <a href={source.url} target="_blank" rel="noopener noreferrer nofollow" className="mt-2 block">
                {/* Hotlinked per Unsplash API guidelines; not re-hosted. */}
                <img
                  src={source.meta.preview}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="h-40 w-full rounded-xl border border-ink-700/60 object-cover"
                />
              </a>
            )}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-500">
            <span title={source.dateConfidence}>
              {source.publishedAt ? `Published ${formatDate(source.publishedAt)}` : "Publication date unknown"}
              {source.publishedAt ? ` · ${relativeAge(source.publishedAt)}` : ""}
            </span>
            {source.dateConfidence !== "unknown" && <span className="text-ink-500/80">({confidenceLabel(source.dateConfidence)})</span>}
            {source.location && (
              <span title={source.location.note ?? source.location.confidence}>
                {source.location.kind === "publisher" ? "Publisher in " : "Event in "}
                {source.location.label} ({confidenceLabel(source.location.confidence)})
              </span>
            )}
            {source.fetched ? (
              <span className="text-acid/80">page fetched</span>
            ) : (
              <span title={source.fetchNote ?? "Only the provider snippet was available"}>snippet only</span>
            )}
          </div>
        </div>
        <ScoreDial score={rank.score} color={lens.color} />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <button type="button" className="btn px-2 py-1 text-[11px]" onClick={() => setShowWhy((value) => !value)} aria-expanded={showWhy}>
          Why this rank?
        </button>
        {onCompare && (
          <button
            type="button"
            className={`btn px-2 py-1 text-[11px] ${selected ? "border-acid/60 text-acid" : ""}`}
            onClick={() => onCompare(source)}
            aria-pressed={selected}
          >
            {selected ? "In compare" : "Compare"}
          </button>
        )}
        {onSave && (
          <button type="button" className="btn px-2 py-1 text-[11px]" onClick={() => onSave(source)} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        )}
        {onBoard && (
          <button type="button" className="btn px-2 py-1 text-[11px]" onClick={() => onBoard(source)}>
            Send to board
          </button>
        )}
        <a href={source.url} target="_blank" rel="noopener noreferrer nofollow" className="btn btn-ghost px-2 py-1 text-[11px]">
          Open source ↗
        </a>
      </div>

      {showWhy && (
        <div className="mt-3 animate-rise rounded-xl border border-ink-700/80 bg-ink-950/60 p-3 text-[12px]">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
            <div>
              <dt className="label">Domain tier</dt>
              <dd className="font-mono text-paper">
                {rank.tier.value.toFixed(2)} <span className="text-ink-500">{rank.tier.label}</span>
              </dd>
            </div>
            <div>
              <dt className="label">Freshness</dt>
              <dd className="font-mono text-paper">
                {rank.freshness.value.toFixed(2)}{" "}
                <span className="text-ink-500">
                  {rank.freshness.ageDays === null ? "no date" : `${Math.round(rank.freshness.ageDays)}d / ${rank.freshness.halfLifeDays}d half-life`}
                </span>
              </dd>
            </div>
            <div>
              <dt className="label">Corroboration</dt>
              <dd className="font-mono text-paper">
                {rank.corroboration.value.toFixed(2)}{" "}
                <span className="text-ink-500">
                  {rank.corroboration.distinctDomains} domain{rank.corroboration.distinctDomains === 1 ? "" : "s"}
                </span>
              </dd>
            </div>
            <div>
              <dt className="label">Spam penalty</dt>
              <dd className="font-mono text-paper">
                −{rank.spam.value.toFixed(2)} {rank.spam.flags.length > 0 && <span className="text-ember">{rank.spam.flags.join(", ")}</span>}
              </dd>
            </div>
          </dl>
          <div className="mt-3 border-t border-ink-800 pt-2">
            <p className="font-mono text-[11px] leading-relaxed text-ink-500">{rank.formula}</p>
            <ul className="mt-2 space-y-1">
              {rank.reasons.map((reason) => (
                <li key={`${reason.label}-${reason.detail}`} className="flex gap-2 text-mute">
                  <span
                    className={`mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full ${
                      reason.direction === "up" ? "bg-acid" : reason.direction === "down" ? "bg-rose" : "bg-ink-500"
                    }`}
                    aria-hidden="true"
                  />
                  <span>
                    <span className="text-paper/90">{reason.label}:</span> {reason.detail}
                  </span>
                </li>
              ))}
            </ul>
            {rank.corroboration.duplicates.length > 0 && (
              <p className="mt-2 text-[11px] text-ink-500">
                Syndicated copies were not counted as independent: {rank.corroboration.duplicates.map(hostOf).join(", ")}
              </p>
            )}
            {source.lensAdjustment && source.lensAdjustment.delta !== 0 && (
              <p className="mt-1 text-[11px] text-ink-500">
                Lens adjustment {source.lensAdjustment.delta > 0 ? "+" : ""}
                {source.lensAdjustment.delta.toFixed(2)}: {source.lensAdjustment.reason}
              </p>
            )}
          </div>
        </div>
      )}
    </article>
  );
}
