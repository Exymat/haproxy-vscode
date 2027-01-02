/** Helpers for walking and validating argument_model slots. */

import { isIP } from "node:net";
import { unquoteConfigToken } from "../parser/tokenUtils";

import { enumNamesForSlotLower } from "./argumentEnumUtils";
import { ArgumentModel, ArgumentSlot } from "../schema/types";
import { ResolvedSchemaKeyword } from "../language/keywordVariant";

const COMMA_LIST_SIGNATURE = /,\[\.\.\.\]\*?/;
const IP_PLACEHOLDER = /<ip>/i;
const INTEGER_TOKEN = /^[+-]?\d+$/;

export function remainingRequiredSlots(
  slots: Array<{ optional?: boolean }>,
  start: number,
): number {
  let required = 0;
  for (let i = start; i < slots.length; i += 1) {
    if (!slots[i]?.optional) {
      required += 1;
    }
  }
  return required;
}

export function enumValuesForSlotLower(
  slot: ArgumentSlot | undefined,
  schemaKw: ResolvedSchemaKeyword | undefined,
  position: number,
): string[] {
  return enumNamesForSlotLower(slot, schemaKw, position);
}

function exclusiveEnumSlot(slot: ArgumentSlot | undefined): boolean {
  return !slot?.value_kind || slot.value_kind === "enum";
}

export function slotRequiresValueMatch(
  slot: ArgumentSlot,
  allowedValues: readonly string[],
  nested = false,
): boolean {
  return (
    ((nested || exclusiveEnumSlot(slot)) && allowedValues.length > 0) ||
    Boolean(slot.comma_list) ||
    (allowedValues.length > 0 && slot.value_kind === "integer")
  );
}

function inBounds(value: string, slot: ArgumentSlot): boolean {
  return (
    INTEGER_TOKEN.test(value) &&
    (slot.minimum === undefined || Number(value) >= slot.minimum) &&
    (slot.maximum === undefined || Number(value) <= slot.maximum)
  );
}

function listMatches(value: string, slot: ArgumentSlot): boolean {
  const parts = value.split(",");
  if (slot.allow_trailing_comma && parts.at(-1) === "") parts.pop();
  const items = slot.ignore_empty ? parts.filter(Boolean) : parts;
  if (
    !items.length ||
    items.includes("") ||
    (slot.max_items !== undefined && items.length > slot.max_items)
  )
    return false;
  if (items.length > 1 && items.some((item) => slot.exclusive_values?.includes(item))) return false;

  let addresses = 0;
  for (const item of items) {
    if (slot.enum?.includes(item)) continue;
    if (slot.element_kind === "integer" && inBounds(item, slot)) continue;
    if (slot.element_kind === "ip" && item === "*") continue;
    if (slot.element_kind === "ip" && isIP(item.replace(/^\[(.*)\]$/, "$1"))) {
      addresses++;
      continue;
    }
    return false;
  }
  return slot.max_ip_literals === undefined || addresses <= slot.max_ip_literals;
}

/** Older API 3 packs only described init-addr in their manual signature. */
function legacyIpList(signatures: readonly string[] | undefined): boolean {
  return !!signatures?.some((s) => COMMA_LIST_SIGNATURE.test(s) && IP_PLACEHOLDER.test(s));
}

/** Validate one configuration word, including its comma-separated elements. */
export function enumArgumentMatches(
  token: string,
  allowedValues: readonly string[],
  signatures: readonly string[] | undefined,
  slot?: ArgumentSlot,
): boolean {
  const value = unquoteConfigToken(token);
  if (slot?.element_kind) {
    if (value.includes("$") || value.includes("%[")) return true;
    return listMatches(value, slot);
  }
  if (slot?.value_kind === "integer") return allowedValues.includes(value) || inBounds(value, slot);
  if (legacyIpList(signatures)) {
    return listMatches(value, {
      element_kind: "ip",
      enum: [...allowedValues],
      max_ip_literals: 1,
      ignore_empty: true,
    });
  }
  if (slot?.comma_list)
    return value
      .split(",")
      .every(
        (part) => part.length > 0 && (!exclusiveEnumSlot(slot) || allowedValues.includes(part)),
      );
  const lower = value.toLowerCase();
  return allowedValues.includes(lower) || allowedValues.includes(lower.split("(", 1)[0]);
}

export function matchesLaterEnumSlot(
  slots: ArgumentSlot[],
  schemaKw: ResolvedSchemaKeyword | undefined,
  slotIdx: number,
  lower: string,
): boolean {
  const base = lower.split("(", 1)[0];
  for (let idx = slotIdx + 1; idx < slots.length; idx += 1) {
    const allowedValues = enumValuesForSlotLower(slots[idx], schemaKw, idx);
    if (allowedValues.includes(lower) || allowedValues.includes(base)) {
      return true;
    }
  }
  return false;
}

export function matchesLaterEnumSlotInModel(
  model: ArgumentModel,
  slotIdx: number,
  lower: string,
  schemaKw: ResolvedSchemaKeyword | undefined,
): boolean {
  return matchesLaterEnumSlot(model.slots, schemaKw, slotIdx, lower);
}

export function signatureRequiresTrailingArgument(signatures: string[], token: string): boolean {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`\\b${escaped}\\s+(?:<|\\{)`, "i");
  return signatures.some((signature) => re.test(signature));
}

export function isKeywordValuePair(
  slot: ArgumentSlot | undefined,
  nextSlot: ArgumentSlot | undefined,
): boolean {
  return Boolean(
    slot?.optional &&
    (slot.enum?.length ?? 0) > 0 &&
    nextSlot?.optional &&
    !(nextSlot.enum?.length ?? 0) &&
    !nextSlot?.variadic,
  );
}

export function skipOptionalSlotGroup(model: ArgumentModel, slotIdx: number): number {
  const slot = model.slots[slotIdx];
  let next = slotIdx + 1;
  if (isKeywordValuePair(slot, model.slots[next])) {
    next += 1;
  }
  return next;
}

export function slotForPosition(model: ArgumentModel, position: number): ArgumentSlot | undefined {
  if (position < model.slots.length) {
    return model.slots[position];
  }
  const tail = model.slots.at(-1);
  return tail?.variadic ? tail : undefined;
}

export function hasArgumentModelValidation(
  model: ArgumentModel | undefined,
): model is ArgumentModel {
  if (!model) {
    return false;
  }
  if (model.max_args !== null && model.max_args !== undefined) {
    return true;
  }
  if (model.min_args > 0) {
    return true;
  }
  return model.slots.some((slot) => (slot.enum?.length ?? 0) > 0);
}
