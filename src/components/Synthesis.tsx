"use client";

import { useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import type { RankedSource, SynthesisResult } from "@/lib/types";

interface SynthesisProps {
  synthesis: SynthesisResult;
  sources: RankedSource[];
  query: string;
}

// Server output has already passed the guard; the client sanitizer is a second
// line of defence and drops images entirely (markdown image exfiltration).
const schema = {
  ...defaultSchema,
  tagNames: (defaultSchema.tagNames ?? []).filter((tag) => tag !== "img"),
  protocols: {
    ...defaultSchema.protocols,
    href: ["http", "https"],
  },
};

export function Synthesis({ synthesis, sources, query }: SynthesisProps) {
  const [copied, setCopied] = useState(false);
  const markdown = useMemo(
    () => synthesis.summary.replace(/\[S(\d+)\]/g, "[S$1](#source-S$1)"),
    [synthesis.summary],
  );

  async function copy() {
    try {
      await navigator.clipboard.writeText(`${query}\n\n${synthesis.summary}\n\nSources:\n${sources.map((s) => `${s.id} ${s.url}`).join("\n")}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="panel p-4" aria-label="Synthesis brief">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-paper">Brief</h2>
        <span className={`rounded-full border px-2 py-0.5 text-[10px] ${synthesis.demo ? "border-ice/40 text-ice" : "border-acid/40 text-acid"}`}>
          {synthesis.demo ? "demo synthesizer" : synthesis.model}
        </span>
        <span className="rounded-full border border-ink-600 px-2 py-0.5 text-[10px] text-mute">citations [S#]</span>
        {synthesis.guarded && <span className="rounded-full border border-ember/40 px-2 py-0.5 text-[10px] text-ember">output guard triggered</span>}
        <button type="button" className="btn ml-auto px-2 py-1 text-[11px]" onClick={() => void copy()}>
          {copied ? "Copied" : "Copy brief"}
        </button>
      </div>

      <div className="prose-finder mt-3 text-[13.5px] leading-relaxed text-paper/90 [&_a]:text-acid [&_a]:underline [&_a]:decoration-acid/40 [&_a]:underline-offset-2 [&_h3]:mt-3 [&_h3]:text-sm [&_h3]:font-semibold [&_li]:ml-4 [&_li]:list-disc [&_p]:mb-2 [&_strong]:text-paper [&_ul]:mb-2">
        <ReactMarkdown
          rehypePlugins={[[rehypeSanitize, schema]]}
          components={{
            a: ({ href, children }) => {
              if (href?.startsWith("#source-")) {
                return (
                  <a href={href} className="rounded bg-acid/10 px-1 font-mono text-[11px] text-acid no-underline hover:bg-acid/20">
                    {children}
                  </a>
                );
              }
              return (
                <a href={href} target="_blank" rel="noopener noreferrer nofollow">
                  {children}
                </a>
              );
            },
            img: () => null,
          }}
        >
          {markdown}
        </ReactMarkdown>
      </div>

      {synthesis.findings.length > 0 && (
        <div className="mt-3 rounded-lg border border-ember/30 bg-ember/5 p-2 text-[11px]">
          <p className="font-semibold text-ember">Output guard findings</p>
          <ul className="mt-1 space-y-0.5 text-mute">
            {synthesis.findings.map((finding, index) => (
              <li key={`${finding.type}-${index}`}>
                {finding.severity}: {finding.detail}
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-3 border-t border-ink-800 pt-2 text-[10px] leading-relaxed text-ink-500">
        Generated from delimited untrusted sources with no tools. Citations point to retrieved pages; the brief can still be wrong. 10-word
        system-prompt shingle checks, URL allowlisting and markdown-image removal run on every output.
      </p>
    </section>
  );
}
