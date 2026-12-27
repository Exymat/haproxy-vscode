/**
 * HAProxy address + port validation aligned with str2sa_range() (tools.c) and PA_O_PORT_* flags.
 */

import { HaproxySchema } from "../schema/types";
import { schemaAddressPolicies, schemaAddressPolicy } from "../schema/samples";

export interface PortAddressPolicy {
  portOk: boolean;
  portMandatory: boolean;
  portRange: boolean;
  portOffset: boolean;
}

export function addressPolicyForSchema(schema: HaproxySchema, name: string): PortAddressPolicy {
  return schemaAddressPolicy(schema, name);
}

export function addressPoliciesForSchema(schema: HaproxySchema): Record<string, PortAddressPolicy> {
  return schemaAddressPolicies(schema);
}

export interface AddressValidationResult {
  valid: boolean;
  message?: string;
  code?:
    | "invalid-address"
    | "missing-port"
    | "port-not-permitted"
    | "port-range-not-permitted"
    | "port-offset-not-permitted"
    | "invalid-port";
}

const ADDRESS_PREFIX_RE =
  /^(?:(?:stream|dgram|quic)\+)?(?:ipv4@|ipv6@|ip@|unix@|uxdg@|uxst@|fd@|abnsz?@|sockpair@|tcp4@|tcp6@|udp4@|udp6@|tcp@|udp@|quic4@|quic6@|mptcp4@|mptcp6@|mptcp@|rhttp@)/i;

const RHTTP_TARGET_RE =
  /^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?\/[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?$/;

const IPV4_OCTET = /^(25[0-5]|2[0-4]\d|[01]?\d\d?)$/;

function stripAddressPrefixes(token: string): { body: string; prefix: string } {
  const match = ADDRESS_PREFIX_RE.exec(token);
  if (!match) {
    return { body: token, prefix: "" };
  }
  return { body: token.slice(match[0].length), prefix: match[0].toLowerCase() };
}

function splitHostAndPort(token: string): {
  host: string;
  portPart: string;
  hadPortSeparator: boolean;
} {
  const trimmed = token.trim();
  if (trimmed.startsWith("[")) {
    const close = trimmed.indexOf("]");
    if (close > 0) {
      const host = trimmed.slice(0, close + 1);
      const rest = trimmed.slice(close + 1);
      if (rest.startsWith(":")) {
        return { host, portPart: rest.slice(1), hadPortSeparator: true };
      }
      return { host, portPart: "", hadPortSeparator: false };
    }
  }

  let hostEnd = trimmed.length;
  let hadPortSeparator = false;
  for (let i = trimmed.length - 1; i >= 0; i -= 1) {
    const ch = trimmed[i];
    if (ch === "]") {
      break;
    }
    if (ch === ":") {
      hostEnd = i;
      hadPortSeparator = true;
      break;
    }
  }

  const host = trimmed.slice(0, hostEnd);
  const portPart = hadPortSeparator ? trimmed.slice(hostEnd + 1) : "";
  if (!host && portPart) {
    return { host: "*", portPart, hadPortSeparator: true };
  }
  return { host, portPart, hadPortSeparator };
}

function isValidIpv4Host(host: string): boolean {
  const parts = host.split(".");
  if (parts.length < 2 || parts.length > 4) {
    return false;
  }
  return parts.every((part) => IPV4_OCTET.test(part));
}

function isValidIpv6Host(host: string): boolean {
  if (host.startsWith("[") && host.endsWith("]")) {
    const inner = host.slice(1, -1);
    return inner.length > 0 && /^[0-9a-fA-F:.]+$/.test(inner);
  }
  return host.includes(":") && /^[0-9a-fA-F:.]+$/.test(host);
}

function isValidHostname(host: string): boolean {
  if (!host || host.length > 253) {
    return false;
  }
  const labels = host.split(".");
  if (labels.some((label) => label.length === 0 || label.length > 63)) {
    return false;
  }
  return labels.every((label) => /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label));
}

function isValidBareHost(host: string): boolean {
  if (!host || host === "*" || host === "::") {
    return true;
  }
  if (!/^[A-Za-z0-9*._-]+$/.test(host)) {
    return false;
  }
  return host === "localhost" || isValidHostname(host);
}

function validateHostShape(host: string): AddressValidationResult {
  const { body } = stripAddressPrefixes(host);
  if (isValidIpv6Host(body)) {
    return { valid: true };
  }
  if (body.includes(".")) {
    const parts = body.split(".");
    const allNumeric = parts.every((part) => /^\d+$/.test(part));
    if (allNumeric) {
      if (isValidIpv4Host(body)) {
        return { valid: true };
      }
      return {
        valid: false,
        message: `invalid IPv4 address '${body}'`,
        code: "invalid-address",
      };
    }
    if (isValidHostname(body)) {
      return { valid: true };
    }
    return {
      valid: false,
      message: `invalid address '${host}'`,
      code: "invalid-address",
    };
  }
  if (isValidBareHost(body)) {
    return { valid: true };
  }
  return {
    valid: false,
    message: `invalid address '${host}'`,
    code: "invalid-address",
  };
}

const PORT_DIGITS = /^\d+$/;
const PORT_DIGITS_OR_EMPTY = /^\d*$/;

function invalidPort(portPart: string): AddressValidationResult {
  return { valid: false, message: `invalid port '${portPart}'`, code: "invalid-port" };
}

function minAllowedPort(policy: PortAddressPolicy): number {
  return policy.portMandatory ? 1 : 0;
}

function portOutOfRange(value: number, policy: PortAddressPolicy): boolean {
  return value < minAllowedPort(policy) || value > 65535;
}

function validatePortOffset(
  portPart: string,
  policy: PortAddressPolicy,
  full: string,
): AddressValidationResult {
  if (!policy.portOffset) {
    return {
      valid: false,
      message: `port offset not permitted here in '${full}'`,
      code: "port-offset-not-permitted",
    };
  }
  const num = portPart.slice(1);
  if (!PORT_DIGITS.test(num)) {
    return invalidPort(portPart);
  }
  return { valid: true };
}

function validatePortRange(
  portPart: string,
  policy: PortAddressPolicy,
  full: string,
): AddressValidationResult {
  if (!policy.portRange) {
    return {
      valid: false,
      message: `port range not permitted here in '${full}'`,
      code: "port-range-not-permitted",
    };
  }
  const dash = portPart.indexOf("-");
  const low = portPart.slice(0, dash);
  const high = portPart.slice(dash + 1);
  if (!PORT_DIGITS.test(low) || !PORT_DIGITS_OR_EMPTY.test(high)) {
    return { valid: false, message: `invalid port range '${portPart}'`, code: "invalid-port" };
  }
  const portLow = Number.parseInt(low, 10);
  const portHigh = high ? Number.parseInt(high, 10) : portLow;
  if (portOutOfRange(portLow, policy)) {
    return invalidPort(low);
  }
  if (!high) {
    return invalidPort("");
  }
  if (portOutOfRange(portHigh, policy)) {
    return invalidPort(high);
  }
  if (portLow > portHigh) {
    return { valid: false, message: `invalid port range '${portPart}'`, code: "invalid-port" };
  }
  return { valid: true };
}

function validateSinglePort(portPart: string, policy: PortAddressPolicy): AddressValidationResult {
  if (!PORT_DIGITS.test(portPart)) {
    return invalidPort(portPart);
  }
  const port = Number.parseInt(portPart, 10);
  if (portOutOfRange(port, policy)) {
    return invalidPort(portPart);
  }
  return { valid: true };
}

function validatePortPart(
  portPart: string,
  policy: PortAddressPolicy,
  full: string,
): AddressValidationResult {
  if (!portPart) {
    if (policy.portMandatory) {
      return {
        valid: false,
        message: `missing port specification in '${full}'`,
        code: "missing-port",
      };
    }
    return { valid: true };
  }

  if (!policy.portOk) {
    return {
      valid: false,
      message: `port specification not permitted here in '${full}'`,
      code: "port-not-permitted",
    };
  }

  if (portPart.startsWith("+") || portPart.startsWith("-")) {
    return validatePortOffset(portPart, policy, full);
  }
  if (portPart.includes("-")) {
    return validatePortRange(portPart, policy, full);
  }
  return validateSinglePort(portPart, policy);
}

function validateRhttpAddress(token: string, policy: PortAddressPolicy): AddressValidationResult {
  const body = token.slice("rhttp@".length);
  if (!body || /^\s*rhttp@/i.test(body)) {
    return { valid: false, message: `invalid address '${token}'`, code: "invalid-address" };
  }
  if (RHTTP_TARGET_RE.test(body)) {
    return { valid: true };
  }
  return validateHaproxyAddress(body, { ...policy, portMandatory: false });
}

export function validateHaproxyAddress(
  token: string,
  policy: PortAddressPolicy,
): AddressValidationResult {
  const trimmed = token.trim();
  if (!trimmed) {
    return { valid: false, message: "address is empty", code: "invalid-address" };
  }

  if (trimmed.toLowerCase().startsWith("rhttp@")) {
    return validateRhttpAddress(trimmed, policy);
  }

  const { body, prefix } = stripAddressPrefixes(trimmed);
  if (body.startsWith("/")) {
    if (policy.portMandatory) {
      const { portPart, hadPortSeparator } = splitHostAndPort(trimmed);
      if (hadPortSeparator) {
        return validatePortPart(portPart, policy, trimmed);
      }
      return {
        valid: false,
        message: `missing port specification in '${trimmed}'`,
        code: "missing-port",
      };
    }
    return body.length > 1
      ? { valid: true }
      : { valid: false, message: "unix socket path is empty", code: "invalid-address" };
  }

  if (prefix.startsWith("udp@") && policy.portRange && policy.portMandatory && !policy.portOffset) {
    return {
      valid: false,
      message: `dgram-type address not acceptable in '${trimmed}'`,
      code: "invalid-address",
    };
  }

  const { host, portPart, hadPortSeparator } = splitHostAndPort(trimmed);
  const hostResult = validateHostShape(host || body);
  if (!hostResult.valid) {
    return hostResult;
  }

  if (!hadPortSeparator) {
    if (policy.portMandatory) {
      return {
        valid: false,
        message: `missing port specification in '${trimmed}'`,
        code: "missing-port",
      };
    }
    return { valid: true };
  }

  return validatePortPart(portPart, policy, trimmed);
}

/** Server/backend address may be ":" alone (inherit port mapping). */
export function isServerMainAddressPlaceholder(token: string): boolean {
  return token.trim() === ":";
}

export function looksLikeAddressToken(token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed || trimmed === ":") {
    return false;
  }
  if (trimmed.startsWith("/") || trimmed === "*" || trimmed === "::") {
    return true;
  }
  if (ADDRESS_PREFIX_RE.test(trimmed)) {
    return true;
  }
  if (trimmed.startsWith("[")) {
    return true;
  }
  const { host, portPart, hadPortSeparator } = splitHostAndPort(trimmed);
  if (hadPortSeparator && portPart) {
    return (
      validateHostShape(host).valid ||
      /^\d/.test(portPart) ||
      portPart.startsWith("+") ||
      portPart.startsWith("-")
    );
  }
  return host.includes(".") || host.includes(":");
}
