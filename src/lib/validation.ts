import { z } from "zod";
import {
  DATA_TYPES,
  DEFAULT_WEIGHTS,
  LENS_IDS,
  type DataType,
  type LensId,
} from "./types";

// LENS_IDS / DATA_TYPES are `as const` tuples, so the runtime values are already
// a valid enum input; the casts keep zod's generic inference (and therefore
// SearchRequest) narrow instead of widening to `string`.
const lensEnum = z.enum(LENS_IDS as unknown as [LensId, ...LensId[]]);
const dataTypeEnum = z.enum(DATA_TYPES as unknown as [DataType, ...DataType[]]);

/** zod's .url() accepts any scheme, including javascript: — require http(s). */
const httpUrlSchema = z
  .string()
  .url()
  .max(2000)
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  }, "Only http(s) URLs are allowed");

export const conversationSchema = z
  .array(
    z.object({
      role: z.enum(["user", "assistant"]),
      content: z.string().min(1).max(500),
    }),
  )
  .max(6)
  .default([]);

export const weightsSchema = z
  .object({
    tier: z.number().min(0).max(1),
    freshness: z.number().min(0).max(1),
    corroboration: z.number().min(0).max(1),
    spam: z.number().min(0).max(1),
  })
  .default(DEFAULT_WEIGHTS);

export const budgetSchema = z
  .object({
    maxPages: z.number().int().min(1).max(24).default(12),
    maxSummaries: z.number().int().min(0).max(12).default(6),
  })
  .default({ maxPages: 12, maxSummaries: 6 });

export const searchSchema = z
  .object({
    query: z.string().trim().min(2, "Query is too short").max(500, "Query is too long"),
    lenses: z.array(lensEnum).max(3).default([]),
    mode: z.enum(["auto", "manual"]).default("auto"),
    filters: z.array(dataTypeEnum).max(6).default([]),
    weights: weightsSchema,
    budget: budgetSchema,
    conversation: conversationSchema,
  })
  .superRefine((value, ctx) => {
    if (value.mode === "manual" && value.lenses.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["lenses"], message: "Manual mode requires at least one lens" });
    }
  });

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().max(80).optional(),
});

export const collectionCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

export const collectionItemSchema = z.object({
  url: httpUrlSchema,
  title: z.string().trim().min(1).max(300),
  lens: lensEnum,
  trustScore: z.number().min(0).max(100),
  publishedAt: z.string().datetime().nullable().optional(),
  payload: z.record(z.unknown()).optional(),
});

export const receiptCreateSchema = z.object({
  searchId: z.string().min(8).max(80),
});

export const receiptVerifySchema = z.object({
  receipts: z
    .array(
      z.object({
        seq: z.number().int().min(1),
        payload: z.string().min(2).max(500_000),
        signature: z.string().min(10).max(200),
        hash: z.string().min(16).max(128),
        prevHash: z.string().min(4).max(128),
      }),
    )
    .min(1)
    .max(50),
});

export const boardCreateSchema = z.object({
  name: z.string().trim().min(1).max(120).default("Untitled board"),
  state: z.record(z.unknown()).optional(),
});

export const boardStateSchema = z.object({
  state: z.record(z.unknown()),
});

export const boardShareSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(["viewer", "editor"]),
});

export const paletteSchema = z.object({
  url: httpUrlSchema,
});

export const extensionTokenSchema = z.object({
  boardId: z.string().min(4).max(80).optional(),
});

export const extensionItemSchema = z.object({
  url: httpUrlSchema,
  title: z.string().trim().min(1).max(300),
});

export const stockSymbolSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{1,5}$/, "Invalid ticker");
