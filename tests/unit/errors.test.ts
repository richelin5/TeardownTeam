import { describe, expect, it } from "vitest";
import { BAD_TICKER_TEXT, describeFailure, edgarSearchUrl, type Observed } from "../../src/ui/errors";

const http = (status: number, extra: Partial<Extract<Observed, { type: "http" }>> = {}): Observed => ({ type: "http", status, json: true, ...extra });
const all: [string, Observed][] = [
  ["400", http(400)], ["404", http(404)], ["422", http(422)], ["429", http(429)], ["502 retry-after", http(502, { retryAfter: "300" })],
  ["502", http(502)], ["503", http(503)], ["500", http(500)], ["non-JSON 200", http(200, { json: false })], ["non-JSON 502", http(502, { json: false })],
  ["offline", { type: "network", online: false }], ["fetch threw online", { type: "network", online: true }],
];

describe("describeFailure", () => {
  it("400: bad ticker, chips, no retry", () => {
    const f = describeFailure("$$", http(400));
    expect(f).toMatchObject({ kind: "bad_ticker", message: BAD_TICKER_TEXT, suggest: true, retry: false });
  });
  it("404: names the ticker, chips and EDGAR search, no retry", () => {
    const f = describeFailure("ZZZZ", http(404));
    expect(f).toMatchObject({ kind: "not_found", message: "We couldn't find 'ZZZZ' among US SEC filers.", suggest: true, edgar: true, retry: false });
    expect(f.next).toMatch(/spelling/);
  });
  it("422: remove or replace, no retry (retry cannot help)", () => {
    const f = describeFailure("SAP", http(422));
    expect(f).toMatchObject({ kind: "unsupported", retry: false });
    expect(f.nextCompare).toMatch(/Remove it or replace/);
    expect(f.nextCompare).not.toMatch(/spelling/i);
  });
  it("429 and 502 with Retry-After: rate limited, wait about 5 minutes, retry button", () => {
    for (const o of [http(429), http(502, { retryAfter: "300" })]) {
      const f = describeFailure("AAPL", o);
      expect(f).toMatchObject({ kind: "rate_limited", retry: true });
      expect(f.next).toMatch(/about 5 minutes/);
    }
  });
  it("502/503/500 and non-JSON bodies: service down, retry, ticker not blamed", () => {
    for (const o of [http(502), http(503), http(500), http(200, { json: false }), http(502, { json: false }), http(404, { json: false })]) {
      const f = describeFailure("AAPL", o);
      expect(f.retry).toBe(true);
      expect(f.message).toMatch(/Nothing is wrong with your ticker/);
      expect(f.nextCompare).not.toMatch(/spelling/i);
    }
  });
  it("offline vs fetch error while online", () => {
    expect(describeFailure("AAPL", { type: "network", online: false })).toMatchObject({ kind: "offline", message: "You look offline. Check your connection.", retry: true });
    expect(describeFailure("AAPL", { type: "network", online: true })).toMatchObject({ kind: "network", retry: true });
  });
  it("429 stays rate-limited even when the body is not JSON", () => {
    expect(describeFailure("AAPL", http(429, { json: false })).kind).toBe("rate_limited");
  });
  it("no message leaks a status code, error code name, path or stack", () => {
    for (const [, o] of all) {
      const f = describeFailure("AAPL", o);
      const text = [f.message, f.next, f.nextCompare].join(" ");
      expect(text).not.toMatch(/\b(4\d\d|5\d\d)\b|upstream_error|not_found|bad_request|internal|\/api|at .*:\d+|undefined|\[object|User-Agent|key/i);
      expect(f.next.length).toBeGreaterThan(10);
    }
  });
});

describe("edgarSearchUrl", () => {
  it("only for validated tickers, https sec.gov", () => {
    expect(edgarSearchUrl("BRK-B")).toBe("https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&type=10-K&company=BRK-B");
    expect(edgarSearchUrl("a b&x=")).toBeNull();
    expect(edgarSearchUrl("")).toBeNull();
  });
});
