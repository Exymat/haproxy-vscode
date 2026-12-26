import { describe, expect, it } from "vitest";

import { findSampleFetchCalls } from "../../../../src/symbolIndex/collectors/sampleFetch";

describe("sampleFetch collector", () => {
  it("skips escaped log-format literals outside quotes while keeping real fetches", () => {
    const calls = findSampleFetchCalls("log-format %%[nbsrv(literal)]-%%%[nbsrv(api)]");
    expect(calls.map((call) => call.args)).toEqual(["api"]);
  });

  it("indexes only real expressions in mixed quoted formats", () => {
    const line =
      'log-format "nbsrv(before) %%[nbsrv(literal)] %(count)[nbsrv(api)] nbsrv(after) %{+Q}[nbsrv(web)]"';
    expect(findSampleFetchCalls(line).map((call) => call.args)).toEqual(["api", "web"]);
  });

  it("scans sample fetches around comments, quotes, and unclosed calls", () => {
    expect(findSampleFetchCalls("acl x nbsrv(api) # nbsrv(other)")).toEqual([
      expect.objectContaining({ fetch: "nbsrv", args: "api", closed: true }),
    ]);
    expect(findSampleFetchCalls('http-request set-header X "nbsrv(api)"')).toEqual([]);
    expect(findSampleFetchCalls('log-format "%[nbsrv(api)]"')[0]?.args).toBe("api");
    expect(findSampleFetchCalls('log-format "%[nbsrv(\\"api\\")]"')[0]?.fetch).toBe("nbsrv");
    expect(findSampleFetchCalls("%[nbsrv(api")).toEqual([
      expect.objectContaining({ fetch: "nbsrv", closed: false }),
    ]);
  });
});
