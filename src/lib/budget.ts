export interface BudgetConfig {
  maxPages: number;
  maxSummaries: number;
}

export interface BudgetSnapshot {
  pagesUsed: number;
  summariesUsed: number;
  pagesSkipped: number;
  summariesSkipped: number;
}

export class QueryBudget {
  readonly config: BudgetConfig;
  private pagesUsed = 0;
  private summariesUsed = 0;
  private pagesSkipped = 0;
  private summariesSkipped = 0;

  constructor(config: BudgetConfig) {
    this.config = {
      maxPages: Math.max(0, Math.min(24, Math.floor(config.maxPages))),
      maxSummaries: Math.max(0, Math.min(12, Math.floor(config.maxSummaries))),
    };
  }

  tryFetch(): boolean {
    if (this.pagesUsed >= this.config.maxPages) {
      this.pagesSkipped++;
      return false;
    }
    this.pagesUsed++;
    return true;
  }

  trySummarize(): boolean {
    if (this.summariesUsed >= this.config.maxSummaries) {
      this.summariesSkipped++;
      return false;
    }
    this.summariesUsed++;
    return true;
  }

  snapshot(): BudgetSnapshot {
    return {
      pagesUsed: this.pagesUsed,
      summariesUsed: this.summariesUsed,
      pagesSkipped: this.pagesSkipped,
      summariesSkipped: this.summariesSkipped,
    };
  }
}

export function defaultBudget(): BudgetConfig {
  return {
    maxPages: Number(process.env.MAX_PAGES_PER_QUERY ?? 12) || 12,
    maxSummaries: Number(process.env.MAX_SUMMARIES_PER_QUERY ?? 6) || 6,
  };
}
