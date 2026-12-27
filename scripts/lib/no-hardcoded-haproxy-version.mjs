/** Keep release-specific behavior visible to the versioned rule support audit. */

const release = /^v?[1-9]\d*\.(?:\d+(?:\.\d+)?(?:r\d+)?(?:-dev)?)?$/i;
const message =
  "Register HAProxy compatibility checks in src/diagnostics/versioned/compatibility.ts or use a registered rule's appliesTo window so the EOL audit can find them.";

const comparisons = new Set(["==", "===", "!=", "!==", "<", "<=", ">", ">="]);
const numericHelpers = new Set(["versionAtLeast", "versionEquals"]);
const rangeHelpers = new Set(["versionInRange", "rangeMatchesAnyVersion"]);

function nameOf(node) {
  if (node?.type === "MemberExpression") return node.property.name ?? node.property.value;
  return node?.name;
}

function declaration(id, sourceCode) {
  for (let scope = sourceCode.getScope(id); scope; scope = scope.upper) {
    const variable = scope.set.get(id.name);
    if (variable) return variable.defs[0];
  }
}

// Resolve local constants at the check site. A release literal alone is data.
function resolve(node, sourceCode) {
  const seen = new Set();
  while (node && !seen.has(node)) {
    seen.add(node);
    if (
      [
        "TSAsExpression",
        "TSNonNullExpression",
        "TSSatisfiesExpression",
        "ChainExpression",
      ].includes(node.type)
    ) {
      node = node.expression;
    } else if (node.type === "Identifier") {
      const def = declaration(node, sourceCode);
      if (def?.parent?.kind !== "const" || def.node.id.type !== "Identifier") break;
      node = def.node.init;
    } else {
      break;
    }
  }
  return node;
}

function versionImport(callee, sourceCode) {
  const subject = callee.type === "MemberExpression" ? callee.object : callee;
  if (subject.type !== "Identifier") return;
  const def = declaration(subject, sourceCode);
  if (
    def?.type !== "ImportBinding" ||
    !/(?:^|\/)haproxyVersion(?:\.js)?$/i.test(def.parent.source.value)
  )
    return;
  return def.node.type === "ImportSpecifier" ? def.node.imported.name : nameOf(callee);
}

function releaseValue(node, sourceCode) {
  const value = resolve(node, sourceCode);
  if (value?.type === "TemplateLiteral")
    return value.quasis.some((part) => release.test(part.value.cooked));
  return typeof value?.value === "string" && release.test(value.value);
}

// Only follow sources of HAProxy releases. VS Code documents, packages and
// protocol versions also expose fields named version, major and minor.
function versionKind(node, sourceCode, allowConversion = true) {
  if (!node) return null;
  if (/^(?:haproxy|hapee|schema)Version$/i.test(nameOf(node))) return "release";
  if (node.type === "Identifier") {
    const def = declaration(node, sourceCode);
    const type = def?.name?.typeAnnotation?.typeAnnotation.typeName?.name;
    if (type === "HaproxyVersion") return "release";
    if (def?.node.id?.type === "ObjectPattern" && def.node.init) {
      const field = def.name.parent.key?.name;
      if (field === "version" && isSchema(def.node.init)) return "release";
      if ((field === "major" || field === "minor") && parsedRelease(def.node.init, sourceCode))
        return "part";
    }
  }
  const value = resolve(node, sourceCode);
  if (value?.type === "MemberExpression") {
    const field = nameOf(value);
    if (field === "version" && isSchema(value.object)) {
      return "release";
    }
    if ((field === "major" || field === "minor") && parsedRelease(value.object, sourceCode))
      return "part";
  }
  if (value?.type === "CallExpression") {
    const name = nameOf(value.callee);
    if (
      ["getConfiguredVersion", "getConfiguredVersionForUri", "readConfiguredVersion"].includes(name)
    )
      return "release";
    if (
      allowConversion &&
      ["parseFloat", "parseInt", "Number"].includes(name) &&
      versionKind(value.arguments[0], sourceCode, false)
    )
      return "part";
  }
  return null;
}

function isSchema(node) {
  return /^(?:schema|haproxySchema|languageData|haproxy|hapee|extensionBundle)$/i.test(
    nameOf(node),
  );
}

function parsedRelease(node, sourceCode) {
  const parsed = resolve(node, sourceCode);
  if (parsed?.type === "CallExpression")
    return (
      (versionImport(parsed.callee, sourceCode) ?? nameOf(parsed.callee)) === "parseHaproxyVersion"
    );
  return (
    parsed?.type === "Identifier" &&
    declaration(parsed, sourceCode)?.name?.typeAnnotation?.typeAnnotation.typeName?.name ===
      "HaproxyVersionParts"
  );
}

function hardcodedComparison(subject, threshold, sourceCode) {
  const kind = versionKind(subject, sourceCode);
  if (!kind) return false;
  return kind === "part"
    ? typeof resolve(threshold, sourceCode)?.value === "number"
    : releaseValue(threshold, sourceCode);
}

function checksHelper(node, sourceCode) {
  const { callee, arguments: args } = node;
  const imported = versionImport(callee, sourceCode);
  const name = imported ?? nameOf(callee);
  if (name === "compareHaproxyVersions") {
    return args.some((arg) => releaseValue(arg, sourceCode));
  }
  if (!numericHelpers.has(name) && !rangeHelpers.has(name)) return false;
  if (!imported && !versionKind(args[0], sourceCode)) return false;
  if (numericHelpers.has(name)) {
    return args.slice(1).some((arg) => typeof resolve(arg, sourceCode)?.value === "number");
  }
  const range = resolve(name === "versionInRange" ? args[1] : args[0], sourceCode);
  return (
    range?.type === "ObjectExpression" &&
    range.properties.some(
      (field) =>
        field.type === "Property" &&
        ["from", "before", "until"].includes(field.key.name ?? field.key.value) &&
        releaseValue(field.value, sourceCode),
    )
  );
}

function checksMethod(node, sourceCode) {
  const { callee, arguments: args } = node;
  if (callee.type !== "MemberExpression") return false;
  const name = nameOf(callee);
  if (
    ["startsWith", "includes", "endsWith", "localeCompare"].includes(name) &&
    hardcodedComparison(callee.object, args[0], sourceCode)
  )
    return true;

  const receiver = resolve(callee.object, sourceCode);
  if (name === "includes" && receiver?.type === "ArrayExpression") {
    return receiver.elements.some((entry) => hardcodedComparison(args[0], entry, sourceCode));
  }
  return (
    ["test", "exec"].includes(name) &&
    receiver?.regex &&
    /\bv?[1-9]\d*\\\./i.test(receiver.regex.pattern) &&
    versionKind(args[0], sourceCode)
  );
}

export default {
  meta: { type: "problem", schema: [], messages: { hardcoded: message } },
  create(context) {
    const { sourceCode } = context;
    const report = (node) => context.report({ node, messageId: "hardcoded" });

    return {
      BinaryExpression(node) {
        if (!comparisons.has(node.operator)) return;
        if (
          hardcodedComparison(node.left, node.right, sourceCode) ||
          hardcodedComparison(node.right, node.left, sourceCode)
        )
          report(node);
      },
      SwitchCase(node) {
        if (node.test && hardcodedComparison(node.parent.discriminant, node.test, sourceCode))
          report(node);
      },
      CallExpression(node) {
        if (checksHelper(node, sourceCode) || checksMethod(node, sourceCode)) report(node);
      },
    };
  },
};
