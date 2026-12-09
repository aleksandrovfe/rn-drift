// Renders an Expo TypeDoc JSON (docs/public/static/data/vXX/<pkg>.json) to Markdown.
// Expo SDK pages contain only <APISection packageName="..."/>; the signatures, @deprecated notes
// and platform tags that matter for version drift live in this JSON.
// Output: "### <Kind>: <name>" per top-level declaration, members as "#### " blocks.

const K = {
  Project: 1, Module: 2, Namespace: 4, Enum: 8, EnumMember: 16, Variable: 32, Function: 64, Class: 128,
  Interface: 256, Constructor: 512, Property: 1024, Method: 2048, CallSignature: 4096, IndexSignature: 8192,
  ConstructorSignature: 16384, Parameter: 32768, TypeLiteral: 65536, TypeParameter: 131072, Accessor: 262144,
  GetSignature: 524288, SetSignature: 1048576, TypeAlias: 2097152, Reference: 4194304,
};
const KIND_LABEL = { [K.Class]: 'Class', [K.Interface]: 'Interface', [K.Function]: 'Function', [K.Variable]: 'Constant',
  [K.Enum]: 'Enum', [K.TypeAlias]: 'Type', [K.Namespace]: 'Namespace', [K.Module]: 'Module' };
// order like the Expo site: components/classes, hooks/functions, interfaces, types, enums
const ORDER = [K.Class, K.Variable, K.Function, K.Namespace, K.Module, K.Interface, K.TypeAlias, K.Enum];

const hidden = (n) => n.flags?.isPrivate || n.flags?.isProtected
  || (n.comment?.blockTags || []).some((t) => ['@hidden', '@internal', '@private'].includes(t.tag))
  || (n.comment?.modifierTags || []).some((t) => ['@hidden', '@internal', '@private'].includes(t))
  || /^_/.test(n.name || '');

// TypeDoc sometimes stores an @example code part without its closing fence; close it
// (fence lines only: a one-line ```x``` is inline code, rewritten to a real block first)
const balance = (t) => {
  t = t.replace(/^(\s*)```([^`\n]+)```\s*$/gm, '$1```\n$1$2\n$1```');
  return (t.match(/^\s*```[^`]*$/gm) || []).length % 2 ? t + '\n```' : t;
};

export function parts(ps = []) {
  return ps.map((p) => {
    if (p.kind === 'inline-tag') return p.text ? `\`${p.text}\`` : (p.target?.name ? `\`${p.target.name}\`` : '');
    return p.text ?? '';
  }).join('').trim();
}
const partsB = (ps) => balance(parts(ps));

export function type(t, depth = 0) {
  if (!t) return 'unknown';
  if (depth > 4) return '…';
  const d = depth + 1;
  switch (t.type) {
    case 'intrinsic': return t.name;
    case 'literal': return t.value === null ? 'null' : typeof t.value === 'string' ? JSON.stringify(t.value)
      : typeof t.value === 'object' ? `${t.value.negative ? '-' : ''}${t.value.value}n` : String(t.value);
    case 'reference': {
      const args = t.typeArguments?.length ? `<${t.typeArguments.map((a) => type(a, d)).join(', ')}>` : '';
      return `${t.qualifiedName && !t.package ? t.qualifiedName : t.name}${args}`;
    }
    case 'array': { const e = type(t.elementType, d); return /[ |&]/.test(e) ? `(${e})[]` : `${e}[]`; }
    case 'union': { // huge literal unions (e.g. 3000+ Material symbol names) are cut: they are data, not API shape
      const xs = t.types.map((x) => type(x, d));
      return xs.length > 40 ? `${xs.slice(0, 40).join(' | ')} | … (${xs.length - 40} more)` : xs.join(' | ');
    }
    case 'intersection': return t.types.map((x) => type(x, d)).join(' & ');
    case 'tuple': return `[${(t.elements || []).map((x) => type(x, d)).join(', ')}]`;
    case 'namedTupleMember': return `${t.name}${t.isOptional ? '?' : ''}: ${type(t.element, d)}`;
    case 'optional': return `${type(t.elementType, d)}?`;
    case 'rest': return `...${type(t.elementType, d)}`;
    case 'query': return `typeof ${type(t.queryType, d)}`;
    case 'typeOperator': return `${t.operator} ${type(t.target, d)}`;
    case 'indexedAccess': return `${type(t.objectType, d)}[${type(t.indexType, d)}]`;
    case 'conditional': return `${type(t.checkType, d)} extends ${type(t.extendsType, d)} ? ${type(t.trueType, d)} : ${type(t.falseType, d)}`;
    case 'mapped': return `{ [${t.parameter} in ${type(t.parameterType, d)}]: ${type(t.templateType, d)} }`;
    case 'templateLiteral': return '`' + t.head + (t.tail || []).map(([x, s]) => '${' + type(x, d) + '}' + s).join('') + '`';
    case 'predicate': return t.targetType ? `${t.asserts ? 'asserts ' : ''}${t.name} is ${type(t.targetType, d)}` : `asserts ${t.name}`;
    case 'inferred': return `infer ${t.name}`;
    case 'unknown': return t.name;
    case 'reflection': {
      const decl = t.declaration || {};
      if (decl.signatures?.length) return decl.signatures.map((s) => `(${params(s)}) => ${type(s.type, d)}`).join(' | ');
      if (decl.children?.length) return `{ ${decl.children.filter((c) => !hidden(c)).map((c) => field(c, d)).join('; ')} }`;
      if (decl.indexSignatures?.length || decl.indexSignature) { const s = decl.indexSignatures?.[0] || decl.indexSignature; return `{ [${s.parameters?.[0]?.name}: ${type(s.parameters?.[0]?.type, d)}]: ${type(s.type, d)} }`; }
      return '{}';
    }
    default: return t.name || t.type || 'unknown';
  }
}

// one member of an object type: `name?: type`
function memberType(c, d = 0) {
  if (c.type) return type(c.type, d);
  if (c.signatures?.length) return type({ type: 'reflection', declaration: { signatures: c.signatures } }, d);
  return 'unknown';
}
const field = (c, d = 0) => `${c.name}${c.flags?.isOptional ? '?' : ''}: ${memberType(c, d)}`;

function params(sig) {
  return (sig.parameters || []).map((p) => `${p.flags?.isRest ? '...' : ''}${p.name}${p.flags?.isOptional || p.defaultValue ? '?' : ''}: ${type(p.type)}`).join(', ');
}
const typeParams = (n) => n.typeParameters?.length ? `<${n.typeParameters.map((p) => p.name + (p.type ? ` extends ${type(p.type)}` : '')).join(', ')}>` : '';

// comment → lines: summary, Deprecated, Platforms, Default, Returns, Example, See
function comment(c, { withExamples = true } = {}) {
  if (!c) return [];
  const out = [];
  const tags = c.blockTags || [];
  const dep = tags.find((t) => t.tag === '@deprecated');
  if (dep) out.push(`**Deprecated.** ${parts(dep.content) || 'This API is deprecated.'}`.trim());
  const sum = partsB(c.summary);
  if (sum) out.push(sum);
  const platforms = tags.filter((t) => t.tag === '@platform').map((t) => parts(t.content)).filter(Boolean);
  if (platforms.length) out.push(`Platforms: ${platforms.join(', ')}`);
  for (const t of tags) {
    const txt = partsB(t.content);
    if (t.tag === '@default' && txt) out.push(`Default: ${txt}`);
    else if ((t.tag === '@returns' || t.tag === '@return') && txt) out.push(`Returns: ${txt}`);
    else if (t.tag === '@see' && txt) out.push(`See: ${txt}`);
    else if (t.tag === '@since' && txt) out.push(`Since: ${txt}`);
    else if (t.tag === '@throws' && txt) out.push(`Throws: ${txt}`);
    else if (t.tag === '@example' && withExamples && txt) out.push(/```/.test(txt) ? `Example:\n${txt}` : `Example:\n\`\`\`ts\n${txt}\n\`\`\``);
  }
  return out;
}

function sigBlock(owner, sig, heading) {
  const lines = [heading];
  lines.push('```ts\n' + `${owner}${sig.name === '__call' ? '' : sig.name}${typeParams(sig)}(${params(sig)}): ${type(sig.type)}` + '\n```');
  lines.push(...comment(sig.comment));
  const ps = (sig.parameters || []).filter((p) => p.comment || p.defaultValue);
  if (ps.length) lines.push('Parameters:\n' + ps.map((p) => `- \`${p.name}${p.flags?.isOptional ? '?' : ''}: ${type(p.type)}\`${p.defaultValue ? ` (default \`${p.defaultValue}\`)` : ''}${p.comment ? ' — ' + comment(p.comment).join(' ') : ''}`).join('\n'));
  return lines.join('\n\n');
}

function member(cls, m, isStatic) {
  if (hidden(m)) return [];
  const owner = isStatic || m.flags?.isStatic ? `${cls}.` : `${cls[0].toLowerCase() + cls.slice(1)}.`;
  if (m.kind === K.Constructor) return (m.signatures || []).map((s) => sigBlock('new ', { ...s, name: cls }, `#### new ${cls}(${params(s)})`));
  if (m.kind === K.Method) return (m.signatures || []).map((s) => sigBlock(owner, s, `#### ${owner}${m.name}(${params(s)})`));
  if (m.kind === K.Accessor) {
    const g = m.getSignature; const s = m.setSignature;
    const t = g ? type(g.type) : type(s?.parameters?.[0]?.type);
    return [[`#### ${owner}${m.name}: ${t}${g && !s ? ' (read-only)' : ''}`, ...comment((g || s)?.comment)].join('\n\n')];
  }
  if (m.kind === K.Property || m.kind === K.Variable) {
    if (m.type?.type === 'reflection' && m.type.declaration?.signatures?.length && !m.comment)
      return m.type.declaration.signatures.map((s) => sigBlock(owner, { ...s, name: m.name, comment: s.comment }, `#### ${owner}${m.name}(${params(s)})`));
    return [[`#### ${owner}${m.name}${m.flags?.isOptional ? '?' : ''}: ${type(m.type)}${m.flags?.isReadonly ? ' (read-only)' : ''}`, ...comment(m.comment)].join('\n\n')];
  }
  return [];
}

function declaration(n, pkg) {
  if (hidden(n)) return '';
  const label = KIND_LABEL[n.kind] || 'API';
  const head = `### ${label}: ${n.name}`;
  const blocks = [];
  switch (n.kind) {
    case K.Function:
      for (const s of n.signatures || []) blocks.push(sigBlock('', s, `${head}${(n.signatures.length > 1) ? ` (overload)` : ''}`));
      return blocks.join('\n\n');
    case K.Class: case K.Interface: {
      const ext = (n.extendedTypes || []).map((t) => type(t)).join(', ');
      blocks.push([head, ...(ext ? [`Extends: \`${ext}\``] : []), ...comment(n.comment)].join('\n\n'));
      for (const m of n.children || []) blocks.push(...member(n.name, m, n.kind === K.Interface ? false : undefined));
      // interfaces describe props/options: owner prefix "props." reads oddly, keep plain name
      return blocks.join('\n\n').replace(n.kind === K.Interface ? new RegExp(`#### ${n.name[0].toLowerCase() + n.name.slice(1)}\\.`, 'g') : /$^/, '#### ');
    }
    case K.Enum:
      blocks.push([head, ...comment(n.comment)].join('\n\n'));
      blocks.push((n.children || []).filter((c) => !hidden(c)).map((c) => `- \`${n.name}.${c.name}\`${c.type ? ` = ${type(c.type)}` : ''}${c.comment ? ' — ' + comment(c.comment, { withExamples: false }).join(' ') : ''}`).join('\n'));
      return blocks.join('\n\n');
    case K.TypeAlias: {
      const t = n.type;
      // object-shaped aliases: fields either on the reflection or (newer TypeDoc) directly on the alias
      const fields = t?.type === 'reflection' ? t.declaration?.children : (!t ? n.children : null);
      if (fields?.length) {
        blocks.push([head, ...comment(n.comment)].join('\n\n'));
        blocks.push(fields.filter((c) => !hidden(c)).map((c) => `- \`${field(c)}\`${c.comment ? ' — ' + comment(c.comment, { withExamples: false }).join(' ') : ''}`).join('\n'));
        return blocks.join('\n\n');
      }
      return [head, '```ts\n' + `type ${n.name}${typeParams(n)} = ${type(t)}` + '\n```', ...comment(n.comment)].join('\n\n');
    }
    case K.Variable: {
      const t = n.type;
      if (t?.type === 'reflection' && t.declaration?.signatures?.length) // components / hooks exported as const
        return t.declaration.signatures.map((s) => sigBlock('', { ...s, name: n.name, comment: s.comment || n.comment }, head)).join('\n\n');
      if (t?.type === 'reflection' && t.declaration?.children?.length) {
        blocks.push([head, ...comment(n.comment)].join('\n\n'));
        for (const m of t.declaration.children) blocks.push(...member(n.name, m, true));
        return blocks.join('\n\n');
      }
      return [head, '```ts\n' + `const ${n.name}: ${type(t)}` + '\n```', ...comment(n.comment)].join('\n\n');
    }
    case K.Namespace: case K.Module:
      return [[head, ...comment(n.comment)].join('\n\n'), ...(n.children || []).map((c) => declaration(c, pkg))].filter(Boolean).join('\n\n');
    default:
      return '';
  }
}

// apiName is used by Expo only as a display name; the JSON is per package
export function renderTypedoc(json, { packageName, apiName } = {}) {
  const kids = (json.children || []).filter((c) => !hidden(c));
  kids.sort((a, b) => (ORDER.indexOf(a.kind) + 1 || 99) - (ORDER.indexOf(b.kind) + 1 || 99) || a.name.localeCompare(b.name));
  // `export default class` shows up as "default"; the Expo site names it after apiName (e.g. Accelerometer)
  const display = apiName || packageName.replace(/^expo-/, '').replace(/(^|-)(\w)/g, (_, __, c) => c.toUpperCase());
  for (const c of kids) if (c.name === 'default') c.name = display;
  const body = kids.map((c) => declaration(c, packageName)).filter(Boolean).join('\n\n');
  return `## API reference: ${apiName || packageName}\n\nPackage: \`${packageName}\`\n\n${body}`;
}
