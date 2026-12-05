import type { NextRequest } from "next/server";
import { requireSession } from "@/lib/auth";
import { decryptString } from "@/lib/crypto";
import { db } from "@/lib/db";
import { ApiError, jsonError } from "@/lib/errors";
import { collectionToMarkdown, collectionToPdfLines, type ExportCollection } from "@/lib/export";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

function safeFilename(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "finder-collection";
}

/** Standard PDF fonts are WinAnsi; replace anything else so export never crashes. */
function winAnsi(text: string): string {
  return text.replace(/[^\u0000-\u00ff]/g, "?");
}

export async function GET(request: NextRequest, { params }: RouteContext): Promise<Response> {
  try {
    const session = await requireSession();
    const { id } = await params;
    const row = await db.collection.findFirst({
      where: { id, userId: session.user.id },
      include: { items: { orderBy: { createdAt: "desc" } } },
    });
    if (!row) throw new ApiError(404, "not_found", "Collection not found.");
    const format = new URL(request.url).searchParams.get("format") === "pdf" ? "pdf" : "md";
    const collection: ExportCollection = {
      name: decryptString(row.nameCipher),
      createdAt: row.createdAt.toISOString(),
      items: row.items.map((item) => ({
        url: item.url,
        title: item.title,
        lens: item.lens,
        trustScore: item.trustScore,
        publishedAt: item.publishedAt?.toISOString() ?? null,
      })),
    };
    const filename = `${safeFilename(collection.name)}.${format}`;
    if (format === "md") {
      return new Response(collectionToMarkdown(collection), {
        headers: {
          "content-type": "text/markdown; charset=utf-8",
          "content-disposition": `attachment; filename="${filename}"`,
          "cache-control": "no-store",
        },
      });
    }

    const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
    const pdf = await PDFDocument.create();
    pdf.setTitle(winAnsi(collection.name));
    pdf.setProducer("Finder");
    pdf.setCreator("Finder collection export");
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const pageWidth = 595.28;
    const pageHeight = 841.89;
    const margin = 48;
    let page = pdf.addPage([pageWidth, pageHeight]);
    let y = pageHeight - margin;

    for (const line of collectionToPdfLines(collection)) {
      const height = line.size * 1.35;
      if (y - height < margin) {
        page = pdf.addPage([pageWidth, pageHeight]);
        y = pageHeight - margin;
      }
      const chunks = line.text.match(/.{1,110}(\s|$)/g) ?? [line.text];
      for (const chunk of chunks) {
        if (y - height < margin) {
          page = pdf.addPage([pageWidth, pageHeight]);
          y = pageHeight - margin;
        }
        page.drawText(winAnsi(chunk.trimEnd()), {
          x: margin,
          y: y - line.size,
          size: line.size,
          font: line.size >= 12 ? bold : font,
          color: rgb(0.12, 0.12, 0.12),
        });
        y -= height;
      }
      y -= line.gap;
    }
    const bytes = await pdf.save();
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${filename}"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
