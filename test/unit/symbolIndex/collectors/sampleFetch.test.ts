import { describe, expect, it } from "vitest";

import { findSampleFetchCalls } from "../../../../src/symbolIndex/collectors/sampleFetch";

describe("sampleFetch collector", () => {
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
