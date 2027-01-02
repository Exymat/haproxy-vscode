/** Configurations to check with both the built-in and pack-provided profiles. */
export function releaseRegressions(id: string): Array<[string, string[]]> {
  const version = Number.parseFloat(id);
  const server = "backend b\n  timeout connect 1s\n  timeout server 1s\n  server s1 127.0.0.1:80 ";
  const bind = "frontend f\n  timeout client 1s\n  bind :80 ";
  const cookie = "backend b\n  mode http\n  cookie SID ";
  const cases: Array<[string, string[]]> = [
    ["backend b\n disabled\n no option httpchk", ["invalid-modifier"]],
    ["backend b\n default option tcp-check", ["invalid-modifier"]],
    ['backend b\n option "httpchk"\n http-check send', []],
    ["backend b\n http-check nonsense", ["unknown-keyword"]],
    ["backend b\n http-check send hdr Host", ["missing-argument"]],
    ["backend b\n tcp-check send", ["missing-argument"]],
    ["backend b\n http-check expect", ["missing-argument"]],
    [
      server.replace("server s1", "disabled\n  default-server check\n  server s1") +
        ' "track" primary',
      ["conflicting-options"],
    ],
    [
      server.replace("server s1", "default-server check\n  server s1") + '"no-check" track primary',
      [],
    ],
    [server + "agent-check", ["missing-required-option"]],
    [server + "agent-check no-agent-check", []],
    [server + "agent-check agent-port 9001", []],
    [server + "port 9001 agent-check", []],
    [server + "agent-check agent-port 0", ["missing-required-option"]],
    [
      server.replace("server s1", "default-server agent-check\n  server s1") + "agent-port 9001",
      [],
    ],
    [
      server.replace("server s1", "default-server agent-port 9001\n  server s1") + "agent-check",
      [],
    ],
    ["defaults\n  option httpchk\nbackend b\n  http-check send", []],
    ["defaults\n  option httpchk\nbackend b\n  http-check send hdr Host api.example.com", []],
    ["defaults\n  option httpchk\nbackend b\n  http-check send hdr Host", ["missing-argument"]],
    ["defaults\n  option httpchk\nbackend b\n  http-check expect status 200-299", []],
    ["defaults\n  option httpchk\nbackend b\n  http-check expect string if", []],
    ["backend b\n  http-check send meth GET uri /health", ["unused-http-check"]],
    ["backend b\n  option httpchk\n  option tcp-check\n  http-check send", ["unused-http-check"]],
    [
      "backend b\n  http-check send\n  option tcp-check",
      version >= 3.4 ? ["unused-http-check"] : [],
    ],
    ["backend b\n  http-check send-state", []],
    ["backend b\n  no option httpchk", ["invalid-modifier"]],
    [
      server.replace("server s1", "default-server check\n  server s1") + "track primary",
      ["conflicting-options"],
    ],
    [
      server.replace("server s1", "default-server check\n  server s1") + "track primary no-check",
      [],
    ],
    [cookie + "insert prefix", ["conflicting-options"]],
    [cookie + "rewrite indirect", ["conflicting-options"]],
    [cookie + "preserve", ["missing-required-option"]],
    [cookie + "prefix preserve indirect", []],
    [cookie + "insert preserve attr rewrite", []],
    [server + "check track primary", ["conflicting-options"]],
    [server + "track primary check", ["conflicting-options"]],
    [server + "cookie check track primary", []],
    [server + "track primary check no-check", []],
    [server + "no-check check track primary", ["conflicting-options"]],
    [
      server.replace("server s1", "server-template s 1") + "check track primary",
      ["conflicting-options"],
    ],
    [server + 'init-addr "libc,none" check', []],
    [server + "init-addr libc,,none", []],
    [server + "init-addr libc,", []],
    [server + "init-addr LIBC,none", ["unknown-value"]],
    [server + "init-addr libc(foo)", ["unknown-value"]],
    [server + "init-addr 1.2.3.4,::1", ["unknown-value"]],
    [server + "resolve-opts check", ["missing-argument"]],
    [server + "resolve-opts allow-dup-ip,bogus", ["unknown-value"]],
    [server + "resolve-opts allow-dup-ip,,ignore-weight", ["unknown-value"]],
    [server + "resolve-opts prevent-dup-ip,ignore-weight check", []],
    [server + "proxy-v2-options ssl,cert-cn", []],
    [server + "proxy-v2-options ssl,wrong", ["unknown-value"]],
    [bind + "ca-ignore-err all,10", ["unknown-value"]],
    [bind + "ca-ignore-err 10,11", []],
    [bind + "ca-ignore-err", ["missing-argument"]],
    [bind + "crt-ignore-err X509_V_ERR_CERT_HAS_EXPIRED", version >= 2.7 ? [] : ["unknown-value"]],
    ["resolvers dns\n  parse-resolv-conf", []],
    ["backend b\n  mode http\n  http-request deny if { status 503 }", ["sample-fetch-context"]],
    ["backend b\n  mode http\n  http-response set-header X-Status %[status]", []],
    [
      "backend b\n  mode http\n  http-request set-header X %[src,table_http_req_rate(missing)]",
      ["missing-reference"],
    ],
    ["backend b\n  mode http\n  http-request set-header X-Flag if", []],
    ["backend b\n  mode http\n  http-request set-header X-Flag", ["missing-argument"]],
    ["backend b\n  mode http\n  http-response set-status 99", ["invalid-value"]],
    ["backend b\n  mode http\n  http-request set-var(txn.value) src if TRUE", []],
    ["backend b\n  mode http\n  http-request set-var(txn.value)", ["missing-argument"]],
    [
      "global\n  tune.maxpollevents 1000001",
      version === 2.8 || version >= 3 ? ["invalid-value"] : [],
    ],
    ["global\n  tune.maxpollevents 1000000", []],
    ["resolvers dns", ["resolvers-no-nameserver"]],
    [
      "defaults web\n  timeout client 5s\nfrontend a\n  bind :80\nfrontend b from web\n  bind :81",
      ["mixed-defaults-use"],
    ],
    ["backend api\n  http-check connect", ["unused-http-check"]],
    ["backend api\n  tcp-check connect", ["unused-tcp-check"]],
    ["frontend f\n  mode http\n  timeout client 30s\n  bind :80", ["missing-http-request-timeout"]],
    [
      "defaults\n  log-format %ci\n  timeout client 5s\nfrontend f\n  bind :80",
      ["log-format-no-log"],
    ],
    ["backend b\n  mode http\n  http-request deny if { req.hdr( }", ["delimiter-unclosed"]],
    ["backend b\n  mode http\n  http-request deny if { req.hdr(host) -m found }", []],
    ["peers cluster", ["incomplete-peers"]],
    ['defaults\n  mode http\n  log-format "%ci:%cp %ST %tsc"', []],
    ['defaults\n  mode http\n  log-format "%notALogVariable"', ["logformat-unknown-alias"]],
    ['frontend f\n  bind ":8080"', ["missing-timeout"]],
    ['backend b\n  server app "127.0.0.1:8080" check', ["missing-timeout"]],
    ["backend b\n  server app '127.0.0.1:8080' check", ["missing-timeout"]],
    ['backend b\n  server app "127.0.0.1:99999" check', ["invalid-port", "missing-timeout"]],
    ["backend b\n  server app 127.0.0.1:80 check addr '127.0.0.1'", ["missing-timeout"]],
    [
      "backend b\n  timeout connect 1s\n  timeout server 1s\n  server s1 127.0.0.1:80 init-addr libc,none",
      [],
    ],
    [
      "backend b\n  timeout connect 1s\n  timeout server 1s\n  server s1 127.0.0.1:80 resolve-opts allow-dup-ip,ignore-weight",
      [],
    ],
    ["backend b\n  option httpchk\n  http-check set-var(check.port) int(1234)", []],
    ["backend b\n  option tcp-check\n  tcp-check set-var(check.port) int(1234)", []],
    [
      "backend b\n  server-template web 1-3 127.0.0.1:8080\n  server-template web 4-6 127.0.0.1:8081",
      ["missing-timeout"],
    ],
    [
      "backend b\n  server-template web 3 127.0.0.1:8080\n  server web2 127.0.0.1:8081",
      ["duplicate-server", "duplicate-server", "missing-timeout"],
    ],
    ["frontend f\n  mode http\n  bind :8080 proto h2", ["missing-timeout"]],
    [
      "frontend f\n  mode http\n  bind :443 ssl crt /etc/haproxy/site.pem alpn h2,http/1.1",
      ["missing-timeout"],
    ],
    ["global\n  nbproc 2", [version < 2.5 ? "deprecated-keyword" : "removed-keyword"]],
    ["backend b\n  stick-table type ip size 1k peers unknown", ["missing-reference"]],
    ["backend b\n  mode http\n  http-request set-header X-Size %[src,hex,length]", []],
    [
      "backend b\n  mode http\n  http-request set-header X-Value %[req.payload(0,4),htonl]",
      ["sample-converter-cast"],
    ],
    [
      "backend b\n  mode http\n  http-request set-header X-Path %[path,regsub(foo)]",
      ["sample-converter-args"],
    ],
    [
      "backend b\n  mode http\n  http-request set-header X-Value %[req.payload(0)]",
      ["sample-fetch-args"],
    ],
  ];
  if (version >= 2.8) {
    cases.push(
      ["global\n  tune.stick-counters 101", version >= 3.3 ? ["invalid-value"] : []],
      ["global\n  tune.stick-counters -1", ["invalid-value"]],
      ["global\n  tune.stick-counters 0", []],
      ["global\n  tune.stick-counters 100", []],
    );
  }
  if (version >= 2.9) {
    cases.push(
      [
        "backend b\n  server srv1 127.0.0.1:80 send-proxy-v2 set-proxy-v2-tlv-fmt",
        ["missing-argument", "missing-timeout"],
      ],
      ["backend b\n  mode log\n  server s1 tcp@127.0.0.1:1514", []],
      [
        "backend b\n  server srv1 192.168.1.1:80 send-proxy-v2 set-proxy-v2-tlv-fmt(0x20) %[fc_pp_tlv(0x20)] check",
        ["missing-timeout"],
      ],
    );
  }
  if (version >= 3.1) cases.push(["traces\n  trace peers start now", []]);
  if (version >= 3.4)
    cases.push([
      "frontend f\n  mode http\n  bind :8080 proto qmux",
      ["experimental-keyword", "missing-timeout"],
    ]);
  if (version >= 3.5) {
    const filters =
      "listen orders\n  mode http\n  timeout client 30s\n  timeout http-request 10s\n  bind *:80\n  filter-config trace id T1 enabled\n  filter-config trace id T2 enabled";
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
  if (version >= 2.5)
    cases.push(
      [bind + 'shards "2"', []],
      [bind + "shards by-thread", []],
      [bind + "shards by-group", version >= 2.8 ? [] : ["unknown-value"]],
      [bind + "shards 0", ["unknown-value"]],
      [bind + "shards -1", ["unknown-value"]],
    );
  if (version >= 3.1)
    cases.push([
      server + "track primary init-state up",
      version >= 3.2 ? ["conflicting-options"] : [],
    ]);
  if (version >= 3.2) cases.push([server + "init-state up init-state none track primary", []]);
  return cases;
}
