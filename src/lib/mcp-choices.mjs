// A choice only changes discovery and selects a single existing handler.
// All validation, account checks, rate limits and receipts stay on that handler.
export function groupTools(tools, groups) {
  const remaining = new Map(tools.map((tool) => [tool.name, tool]));
  const choices = new Map();
  const listed = [];
  for (const [name, { description, options }] of Object.entries(groups)) {
    const targets = new Map();
    const properties = {};
    const members = [];
    for (const [key, target] of Object.entries(options)) {
      const tool = remaining.get(target);
      if (!tool) continue;
      remaining.delete(target);
      targets.set(key, target);
      members.push(tool);
      properties[key] = { ...tool.inputSchema, description: tool.description };
    }
    if (!members.length) continue;
    const { securitySchemes, _meta } = members[0];
    if (
      members.some(
        (member) =>
          JSON.stringify(member.securitySchemes) !== JSON.stringify(securitySchemes) ||
          JSON.stringify(member._meta) !== JSON.stringify(_meta)
      )
    ) {
      throw new Error('Grouped operations must require the same base grants and metadata');
    }
    choices.set(name, targets);
    const hints = members.map((member) => member.annotations);
    listed.push({
      name,
      description: `${description} Supply exactly one named option containing its arguments.`,
      inputSchema: {
        type: 'object',
        properties,
        minProperties: 1,
        maxProperties: 1,
        additionalProperties: false,
      },
      ...(securitySchemes ? { securitySchemes } : {}),
      ...(_meta ? { _meta } : {}),
      ...(hints.every(Boolean)
        ? {
            annotations: {
              readOnlyHint: hints.every((hint) => hint.readOnlyHint === true),
              destructiveHint: hints.some(
                (hint) =>
                  hint.destructiveHint === true ||
                  (hint.readOnlyHint !== true && hint.destructiveHint !== false)
              ),
              idempotentHint: hints.every((hint) => hint.idempotentHint === true),
              openWorldHint: hints.some((hint) => hint.openWorldHint !== false),
            },
          }
        : {}),
    });
  }
  return {
    tools: [...listed, ...remaining.values()],
    resolve(name, args) {
      const options = choices.get(name);
      if (!options) return { name, args };
      if (!isObject(args) || Object.keys(args).length !== 1) return null;
      const key = Object.keys(args)[0];
      const target = options.get(key);
      return target && isObject(args[key]) ? { name: target, args: args[key] } : null;
    },
  };
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
