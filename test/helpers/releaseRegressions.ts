/** Configurations to check with both the built-in and pack-provided profiles. */
export function releaseRegressions(id: string): Array<[string, string[]]> {
  const version = Number.parseFloat(id);
  const cases: Array<[string, string[]]> = [
    ['defaults\n  mode http\n  log-format "%ci:%cp %ST %tsc"', []],
    ['defaults\n  mode http\n  log-format "%notALogVariable"', ["logformat-unknown-alias"]],
    ['frontend f\n  bind ":8080"', []],
    ['backend b\n  server app "127.0.0.1:8080" check', []],
    ["backend b\n  server app '127.0.0.1:8080' check", []],
    ['backend b\n  server app "127.0.0.1:99999" check', ["invalid-port"]],
    ["backend b\n  server app 127.0.0.1:80 check addr '127.0.0.1'", []],
    ["backend b\n  option httpchk\n  http-check set-var(check.port) int(1234)", []],
    ["backend b\n  option tcp-check\n  tcp-check set-var(check.port) int(1234)", []],
    [
      "backend b\n  server-template web 1-3 127.0.0.1:8080\n  server-template web 4-6 127.0.0.1:8081",
      [],
    ],
    [
      "backend b\n  server-template web 3 127.0.0.1:8080\n  server web2 127.0.0.1:8081",
      ["duplicate-server", "duplicate-server"],
    ],
    ["frontend f\n  mode http\n  bind :8080 proto h2", []],
    ["frontend f\n  mode http\n  bind :443 ssl crt /etc/haproxy/site.pem alpn h2,http/1.1", []],
    ["global\n  nbproc 2", [version < 2.5 ? "deprecated-keyword" : "removed-keyword"]],
    ["backend b\n  stick-table type ip size 1k peers unknown", ["missing-reference"]],
  ];
  if (version >= 2.9) {
    cases.push(
      [
        "backend b\n  server srv1 127.0.0.1:80 send-proxy-v2 set-proxy-v2-tlv-fmt",
        ["missing-argument"],
      ],
      ["backend b\n  mode log\n  server s1 tcp@127.0.0.1:1514", []],
      [
        "backend b\n  server srv1 192.168.1.1:80 send-proxy-v2 set-proxy-v2-tlv-fmt(0x20) %[fc_pp_tlv(0x20)] check",
        [],
      ],
    );
  }
  if (version >= 3.1) cases.push(["traces\n  trace peers start now", []]);
  if (version >= 3.4)
    cases.push(["frontend f\n  mode http\n  bind :8080 proto qmux", ["experimental-keyword"]]);
  if (version >= 3.5) {
    const filters =
      "listen orders\n  mode http\n  bind *:80\n  filter-config trace id T1 enabled\n  filter-config trace id T2 enabled";
    cases.push(
      [
        "defaults filters\n  mode http\n  filter-config bwlim-out id download default-limit 1m default-period 1s",
        [],
      ],
      [filters + "\n  filter-sequence response trace/T2:before(trace/T1)", []],
      [
        filters + "\n  filter-sequence request trace/T2:after(trace/unknown)",
        ["missing-reference"],
      ],
    );
  }
  return cases;
}
