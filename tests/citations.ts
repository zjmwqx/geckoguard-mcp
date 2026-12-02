import { expect } from "vitest";

interface Evidence {
  id: string;
  source: string;
  endpoint: string;
  fetchedAt: string;
  mode: string;
  jsonPath: string;
  rawExcerpt: unknown;
}

const citationTag = /\[((?:cg|rpc|policy|req|calc|issuer|equity)_\d+)\]/g;

export function expectCitationsResolve(value: unknown, citations: Record<string, Evidence>): void {
  for (const [id, record] of Object.entries(citations)) {
    expect(record.id).toBe(id);
    expect(record.source).toBeTruthy();
    expect(record.endpoint).toMatch(/^(?:https?|snapshot|geckoguard):\/\//);
    expect(Number.isFinite(Date.parse(record.fetchedAt))).toBe(true);
    expect(record.mode).toMatch(/^(?:LIVE_PRO|LIVE_PUBLIC|SNAPSHOT)$/);
    expect(record.jsonPath).toBeTruthy();
    expect(record).toHaveProperty("rawExcerpt");
  }

  const visit = (entry: unknown) => {
    if (typeof entry === "string") {
      for (const [, id] of entry.matchAll(citationTag)) {
        expect(citations[id!], `Unresolved citation ${id}`).toBeDefined();
      }
    } else if (Array.isArray(entry)) {
      entry.forEach(visit);
    } else if (entry && typeof entry === "object") {
      for (const [key, nested] of Object.entries(entry)) {
        if (key === "citationIds" && Array.isArray(nested)) {
          for (const id of nested) expect(citations[id], `Unresolved citation ${id}`).toBeDefined();
        }
        if (key !== "citations") visit(nested);
      }
    }
  };

  visit(value);
}
