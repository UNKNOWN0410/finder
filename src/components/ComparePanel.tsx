"use client";

import type { RankedSource } from "@/lib/types";
import { formatDate, hostOf } from "@/lib/format";
import { lensMeta } from "@/lib/lens-meta";

interface ComparePanelProps {
  sources: RankedSource[];
  onRemove: (id: string) => void;
  onClose: () => void;
}

interface Contradiction {
  kind: "date" | "trust" | "cluster";
  label: string;
  detail: string;
}

function findContradictions(sources: RankedSource[]): Contradiction[] {
  const out: Contradiction[] = [];
  for (let i = 0; i < sources.length; i += 1) {
    for (let j = i + 1; j < sources.length; j += 1) {
      const a = sources[i];
      const b = sources[j];
      if (a.publishedAt && b.publishedAt) {
        const delta = Math.abs(new Date(a.publishedAt).getTime() - new Date(b.publishedAt).getTime());
        if (delta > 45 * 86_400_000) {
          out.push({
            kind: "date",
            label: `Dates differ by ${Math.round(delta / 86_400_000)} days`,
            detail: `${hostOf(a.url)} says ${formatDate(a.publishedAt)}; ${hostOf(b.url)} says ${formatDate(b.publishedAt)}. Check whether one is a revision or a different event.`,
          });
        }
      }
      if (Math.abs(a.rank.score - b.rank.score) >= 30) {
        out.push({
          kind: "trust",
          label: `Trust spread of ${Math.round(Math.abs(a.rank.score - b.rank.score))} points`,
          detail: `${a.id} scores ${Math.round(a.rank.score)}, ${b.id} scores ${Math.round(b.rank.score)}. Open “why this rank?” before treating them as equally reliable.`,
        });
      }
      if (a.rank.corroboration.clusterId === b.rank.corroboration.clusterId && hostOf(a.url) !== hostOf(b.url)) {
        out.push({
          kind: "cluster",
          label: "Same story, different publishers",
          detail: `${hostOf(a.url)} and ${hostOf(b.url)} cluster together — treat them as one claim unless you find independent evidence.`,
        });
      }
    }
  }
  return out.slice(0, 8);
}

export function ComparePanel({ sources, onRemove, onClose }: ComparePanelProps) {
  const contradictions = findContradictions(sources);
  return (
    <aside className="panel sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto scroll-thin p-4" aria-label="Compare sources">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">Compare</h2>
        <span className="font-mono text-[11px] text-ink-500">{sources.length}/4</span>
        <button type="button" className="btn btn-ghost ml-auto px-2 py-1 text-[11px]" onClick={onClose}>
          Close
        </button>
      </div>
      {sources.length === 0 ? (
        <p className="mt-3 text-[12px] text-mute">Pick up to four cards with “Compare”. Dates, trust and clustering are laid side by side.</p>
      ) : (
        <>
          <div className="mt-3 space-y-3">
            {sources.map((source) => (
              <div key={source.id} className="rounded-xl border border-ink-700 bg-ink-950/50 p-3">
                <div className="flex items-start gap-2">
                  <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: lensMeta(source.lens).color }} />
                  <a href={source.url} target="_blank" rel="noopener noreferrer nofollow" className="text-[12px] font-medium leading-snug hover:text-acid">
                    {source.title}
                  </a>
                  <button type="button" className="ml-auto text-ink-500 hover:text-rose" onClick={() => onRemove(source.id)} aria-label={`Remove ${source.title}`}>
                    ×
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-mute">{source.snippet}</p>
                <dl className="mt-2 grid grid-cols-2 gap-1 text-[10px]">
                  <dt className="text-ink-500">Trust</dt>
                  <dd className="text-right font-mono text-paper">{source.rank.score.toFixed(1)}</dd>
                  <dt className="text-ink-500">Published</dt>
                  <dd className="text-right text-paper">{source.publishedAt ? formatDate(source.publishedAt) : "unknown"}</dd>
                  <dt className="text-ink-500">Location</dt>
                  <dd className="text-right text-paper">{source.location?.label ?? "unknown"}</dd>
                  <dt className="text-ink-500">Cluster</dt>
                  <dd className="text-right font-mono text-ink-500">{source.rank.corroboration.clusterId.slice(0, 8)}</dd>
                </dl>
              </div>
            ))}
          </div>

          <h3 className="label mt-4">Possible contradictions</h3>
          {contradictions.length === 0 ? (
            <p className="mt-1 text-[11px] text-ink-500">No date, trust or cluster conflicts detected. That is not proof the claims agree.</p>
          ) : (
            <ul className="mt-1 space-y-2">
              {contradictions.map((item, index) => (
                <li key={`${item.kind}-${index}`} className="rounded-lg border border-ember/30 bg-ember/5 p-2 text-[11px]">
                  <span className="font-semibold text-ember">{item.label}</span>
                  <p className="mt-0.5 text-mute">{item.detail}</p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </aside>
  );
}
