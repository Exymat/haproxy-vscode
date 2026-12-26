import { describe, expect, it } from "vitest";

import { provideSignatureHelp } from "../../../src/signatureHelp";
import { cursorAtLineEnd } from "../../helpers/cursor";
import { createDocument } from "../../helpers/document";
import { loadSchema, loadSchemaBundle } from "../../helpers/schema";

const schema = loadSchema("3.4");
const bundle = loadSchemaBundle("3.4");

describe("signatureHelp", () => {
  it("keeps later variadic arguments on the final declared parameter", () => {
    const keyword = schema.keywords.errorfile;
    const makeVariadic = (model: typeof keyword.argument_model) => {
      expect(model).toBeDefined();
      if (!model) {
        throw new Error("expected errorfile argument slots");
      }
      return {
        ...model,
        slots: model.slots.map((slot, index) =>
          index === model.slots.length - 1 ? { ...slot, variadic: true } : slot,
        ),
      };
    };
    const variadicSchema = {
      ...schema,
      keywords: {
        ...schema.keywords,
        errorfile: {
          ...keyword,
          argument_model: makeVariadic(keyword.argument_model),
          variants: keyword.variants?.map((variant) => ({
            ...variant,
            argument_model: makeVariadic(variant.argument_model),
          })),
        },
      },
    };
    const text = "defaults\n    errorfile 400 a b c";
    const help = provideSignatureHelp(
      createDocument(text),
      cursorAtLineEnd(text, 1),
      variadicSchema,
      bundle.languageData,
      4000,
    );
    expect(help?.activeParameter).toBe(1);
  });
  it("provides signature help from argument models", () => {
    const doc = createDocument("defaults\n    errorfile 400 ");
    const help = provideSignatureHelp(
      doc,
      cursorAtLineEnd("defaults\n    errorfile 400 ", 1),
      schema,
      bundle.languageData,
      4000,
    );
    expect(help?.signatures[0]?.label).toContain("errorfile");
    expect(help?.signatures[0]?.parameters.length).toBeGreaterThan(0);
  });

  it("returns null for oversized documents and unmatched lines", () => {
    const oversized = createDocument("defaults\n    errorfile 400 /tmp/a");
    expect(
      provideSignatureHelp(
        oversized,
        cursorAtLineEnd("defaults\n    errorfile 400 /tmp/a", 1),
        schema,
        bundle.languageData,
        1,
      ),
    ).toBeNull();

    const unmatched = createDocument("frontend web\n    ");
    expect(
      provideSignatureHelp(
        unmatched,
        cursorAtLineEnd("frontend web\n    ", 1),
        schema,
        bundle.languageData,
        4000,
      ),
    ).toBeNull();
  });

  it("returns null when signatures are empty and clamps active parameter", () => {
    const noSignaturesSchema = {
      ...schema,
      keywords: {
        ...schema.keywords,
        mode: {
          ...schema.keywords.mode,
          signatures: [],
          variants: (schema.keywords.mode.variants ?? []).map((variant) => ({
            ...variant,
            signatures: [],
          })),
        },
      },
    };
    const modeLang = bundle.languageData.keywords.mode;
    const noSignaturesData = {
      ...bundle.languageData,
      keywords: {
        ...bundle.languageData.keywords,
        mode: modeLang
          ? {
              ...modeLang,
              signatures: [],
              variants: (modeLang.variants ?? []).map((variant) => ({
                ...variant,
                signatures: [],
              })),
            }
          : modeLang,
      },
    };
    expect(
      provideSignatureHelp(
        createDocument("defaults\n    mode "),
        cursorAtLineEnd("defaults\n    mode ", 1),
        noSignaturesSchema,
        noSignaturesData,
        4000,
      ),
    ).toBeNull();

    const modeBase = schema.keywords.mode;
    expect(modeBase).toBeDefined();
    const schemaNoModel = {
      ...schema,
      keywords: {
        ...schema.keywords,
        mode: {
          ...modeBase,
          argument_model: undefined,
          variants: (modeBase.variants ?? []).map((variant) => ({
            ...variant,
            argument_model: undefined,
          })),
        },
      },
    };
    const modeHelp = provideSignatureHelp(
      createDocument("defaults\n    mode "),
      cursorAtLineEnd("defaults\n    mode ", 1),
      schemaNoModel,
      bundle.languageData,
      4000,
    );
    expect(modeHelp?.signatures.length).toBeGreaterThan(0);
    expect(modeHelp?.signatures[0]?.parameters ?? []).toEqual([]);

    const clampHelp = provideSignatureHelp(
      createDocument("defaults\n    errorfile 400 /tmp/a EXTRA"),
      cursorAtLineEnd("defaults\n    errorfile 400 /tmp/a EXTRA", 1),
      schema,
      bundle.languageData,
      4000,
    );
    expect(clampHelp?.activeParameter).toBe(1);
  });

  it("labels optional argument slots and uses language signatures as fallback", () => {
    const help = provideSignatureHelp(
      createDocument("frontend web\n    bind :80 "),
      cursorAtLineEnd("frontend web\n    bind :80 ", 1),
      schema,
      bundle.languageData,
      4000,
    );
    expect(help?.signatures[0]?.parameters.some((param) => String(param.label).includes("["))).toBe(
      true,
    );

    const errorfile = schema.keywords.errorfile;
    const untypedSlots = {
      ...schema,
      keywords: {
        ...schema.keywords,
        errorfile: {
          ...errorfile,
          argument_model: errorfile.argument_model
            ? {
                ...errorfile.argument_model,
                slots: errorfile.argument_model.slots.map((slot) => ({
                  ...slot,
                  value_kind: undefined,
                })),
              }
            : errorfile.argument_model,
          variants: (errorfile.variants ?? []).map((variant) => ({
            ...variant,
            argument_model: variant.argument_model
              ? {
                  ...variant.argument_model,
                  slots: variant.argument_model.slots.map((slot) => ({
                    ...slot,
                    value_kind: undefined,
                  })),
                }
              : variant.argument_model,
          })),
        },
      },
    };
    const untyped = provideSignatureHelp(
      createDocument("defaults\n    errorfile 400 "),
      cursorAtLineEnd("defaults\n    errorfile 400 ", 1),
      untypedSlots,
      bundle.languageData,
      4000,
    );
    expect(untyped?.signatures[0]?.parameters[0]?.label).toBe("<argument>");

    const describedErrorfile = {
      ...schema,
      keywords: {
        ...schema.keywords,
        errorfile: {
          ...errorfile,
          arguments: [
            { parameter: "status", description: "HTTP status", values: [] },
            { parameter: "file", description: "error file path", values: [] },
          ],
          variants: (errorfile.variants ?? []).map((variant) => ({
            ...variant,
            arguments: [
              { parameter: "status", description: "HTTP status", values: [] },
              { parameter: "file", description: "error file path", values: [] },
            ],
          })),
        },
      },
    };
    const described = provideSignatureHelp(
      createDocument("defaults\n    errorfile 400 "),
      cursorAtLineEnd("defaults\n    errorfile 400 ", 1),
      describedErrorfile,
      bundle.languageData,
      4000,
    );
    expect(described?.signatures[0]?.parameters[0]?.documentation).toBeDefined();

    const undocumentedErrorfile = {
      ...schema,
      keywords: {
        ...schema.keywords,
        errorfile: {
          ...errorfile,
          arguments: [],
          variants: (errorfile.variants ?? []).map((variant) => ({
            ...variant,
            arguments: [],
          })),
        },
      },
    };
    const undocumented = provideSignatureHelp(
      createDocument("defaults\n    errorfile 400 "),
      cursorAtLineEnd("defaults\n    errorfile 400 ", 1),
      undocumentedErrorfile,
      bundle.languageData,
      4000,
    );
    expect(undocumented?.signatures[0]?.parameters[0]?.documentation).toBeUndefined();
  });
});
