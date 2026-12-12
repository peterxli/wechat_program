import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2019 from 'ajv/dist/2019';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';

/** 契约一致性工具：以 contracts/openapi.yaml（v1.0.0）为唯一事实来源，校验后端响应的字段/类型/枚举/必填。 */
export const OPENAPI_PATH = resolve(__dirname, '../../../contracts/openapi.yaml');
export const doc: any = parse(readFileSync(OPENAPI_PATH, 'utf8'));

type Json = any;

function transform(node: Json, inAllOf = false): Json {
  if (Array.isArray(node)) return node.map((n) => transform(n, false));
  if (!node || typeof node !== 'object') return node;
  const out: Json = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === 'allOf') out[k] = (v as Json[]).map((x) => transform(x, true));
    else if (k === 'example' || k === 'description') continue;
    else out[k] = transform(v, false);
  }
  // 严格：未声明字段视为契约外字段
  if (out.type === 'object' && out.properties && !inAllOf && !out['x-composed'] && out.additionalProperties === undefined) out.additionalProperties = false;
  if (out.nullable === true) {
    const { nullable: _n, ...rest } = out;
    return { anyOf: [rest, { type: 'null' }] };
  }
  return out;
}

// 被 allOf 组合引用的 Schema（如响应封装、PageMeta）不加 additionalProperties:false
function collectAllOfRefs(node: Json, acc: Set<string>) {
  if (Array.isArray(node)) node.forEach((n) => collectAllOfRefs(n, acc));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === 'allOf') for (const m of v as Json[]) if (m?.$ref) acc.add(String(m.$ref).split('/').pop()!);
      collectAllOfRefs(v, acc);
    }
  }
}
const composed = new Set<string>();
collectAllOfRefs(doc, composed);
for (const name of composed) {
  const sch = doc.components.schemas[name];
  if (sch && sch.type === 'object') sch['x-composed'] = true;
}
const transformed = transform(doc);
const ajv = new Ajv2019({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ $id: 'openapi', ...transformed });

export const validators = new Map<string, ReturnType<typeof ajv.compile>>();
function validatorFor(pointer: string) {
  let v = validators.get(pointer);
  if (!v) {
    v = ajv.compile({ $ref: `openapi#${pointer}` });
    validators.set(pointer, v);
  }
  return v;
}

const enc = (s: string) => s.replace(/~/g, '~0').replace(/\//g, '~1');

export function schemaPointer(name: string) {
  return `/components/schemas/${name}`;
}

export function expectSchema(name: string, data: unknown): string[] {
  const v = validatorFor(schemaPointer(name));
  return v(data) ? [] : (v.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message} ${JSON.stringify(e.params)}`);
}

interface Template {
  path: string;
  re: RegExp;
  literal: number;
}
export const templates: Template[] = Object.keys(doc.paths).map((p) => ({
  path: p,
  re: new RegExp(`^${p.replace(/\{[^}]+\}/g, '[^/]+')}$`),
  literal: p.replace(/\{[^}]+\}/g, '').length,
}));

export function matchTemplate(urlPath: string, method: string): string | null {
  const cands = templates.filter((t) => t.re.test(urlPath) && doc.paths[t.path][method.toLowerCase()]).sort((a, b) => b.literal - a.literal);
  return cands[0]?.path ?? null;
}

/** 校验一次响应；返回错误列表（空=通过） */
export function validateResponse(method: string, urlPath: string, status: number, body: unknown): string[] {
  const tpl = matchTemplate(urlPath, method);
  if (!tpl) return [`契约中不存在 ${method} ${urlPath}`];
  const op = doc.paths[tpl][method.toLowerCase()];
  const resp = op.responses?.[String(status)];
  if (!resp) return [`契约未声明 ${method} ${tpl} 的 ${status} 响应`];
  const schema = resp.content?.['application/json']?.schema;
  if (!schema) return [];
  const pointer = `/paths/${enc(tpl)}/${method.toLowerCase()}/responses/${status}/content/application~1json/schema`;
  const v = validatorFor(pointer);
  return v(body) ? [] : (v.errors ?? []).map((e) => `${method} ${tpl} → ${e.instancePath || '/'} ${e.message} ${JSON.stringify(e.params)}`);
}

export const OPERATIONS: Array<{ method: string; path: string }> = Object.entries(doc.paths).flatMap(([p, ops]) =>
  Object.keys(ops as object)
    .filter((m) => ['get', 'post', 'put', 'patch', 'delete'].includes(m))
    .map((m) => ({ method: m.toUpperCase(), path: p })),
);
