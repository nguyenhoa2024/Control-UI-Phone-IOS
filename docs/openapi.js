/**
 * docs/openapi.js
 * -----------------------------------------------------------------------------
 * Chuyển registry (docs/api-registry.js) sang:
 *   - OpenAPI 3.0  (buildOpenAPI)
 *   - Postman Collection v2.1 (buildPostman)
 *   - Insomnia v4 export (buildInsomnia)
 *
 * Tất cả sinh tự động từ registry -> thêm API mới chỉ cần sửa registry.
 */
'use strict';

const registry = require('./api-registry');
const policy = require('./policy');

/** Chuyển '/api/view/{slug}/info' giữ nguyên cho OpenAPI (đã dùng {param}). */
function toOpenApiPath(p) { return p; }

/** Sinh JSON Schema đơn giản từ danh sách fields. */
function schemaFromFields(body) {
  if (!body) return undefined;
  const props = {};
  const required = [];
  for (const f of (body.fields || [])) {
    const t = /number/.test(f.type) ? 'number' : /bool/.test(f.type) ? 'boolean' : 'string';
    props[f.name] = { type: t, description: f.desc ? (f.desc.vi || f.desc.en) : undefined };
    if (f.required) required.push(f.name);
  }
  const schema = { type: 'object', properties: props };
  if (required.length) schema.required = required;
  if (body.example) schema.example = body.example;
  return schema;
}

function buildOpenAPI(lang = 'vi') {
  const pick = (o) => (o ? (o[lang] || o.vi || o.en) : undefined);
  const paths = {};
  // CHỈ công khai endpoint dành cho Developer (đã lọc + làm sạch qua policy)
  const publicEndpoints = policy.publicEndpoints();
  const tags = policy.publicGroups().map((g) => ({ name: g.id, description: pick(g.label) }));

  for (const e of publicEndpoints) {
    const p = toOpenApiPath(e.path);
    paths[p] = paths[p] || {};
    const op = {
      tags: [e.group],
      summary: pick(e.summary),
      description: pick(e.description),
      operationId: e.id,
      parameters: [],
      responses: {},
    };
    // Path params
    for (const pp of e.pathParams) {
      op.parameters.push({ name: pp.name, in: 'path', required: true, schema: { type: 'string' }, example: pp.example, description: pp.desc ? pick(pp.desc) : undefined });
    }
    // Query
    for (const q of e.query) {
      op.parameters.push({ name: q.name, in: 'query', required: !!q.required, schema: { type: 'string' }, example: q.example, description: q.desc ? pick(q.desc) : undefined });
    }
    // Body
    if (e.body) {
      op.requestBody = {
        required: true,
        content: { 'application/json': { schema: schemaFromFields(e.body) } },
      };
    }
    // (Cơ chế xác thực nội bộ được ẩn khỏi tài liệu Developer)
    // Responses
    for (const [code, r] of Object.entries(e.responses)) {
      op.responses[code] = { description: 'OK', content: { 'application/json': { example: r.example } } };
    }
    for (const er of e.errors) {
      op.responses[String(er.code)] = { description: er.message, content: { 'application/json': { example: er.example } } };
    }
    op['x-status'] = e.status;
    op['x-version'] = e.version;
    paths[p][e.method.toLowerCase()] = op;
  }

  return {
    openapi: '3.0.3',
    info: {
      title: registry.meta.title,
      version: registry.meta.version,
      description: pick(registry.meta.description),
    },
    tags,
    paths,
  };
}

/** Postman Collection v2.1 */
function buildPostman(baseUrl = '{{baseUrl}}', lang = 'vi') {
  const pick = (o) => (o ? (o[lang] || o.vi || o.en) : '');
  const folders = {};
  const groups = policy.publicGroups();
  for (const g of groups) folders[g.id] = { name: g.id, item: [] };

  for (const e of policy.publicEndpoints()) {
    let url = baseUrl + e.path.replace(/\{(\w+)\}/g, ':$1');
    const req = {
      name: `${e.method} ${e.path}`,
      request: {
        method: e.method,
        header: (e.headers || []).map((h) => ({ key: h.name, value: h.value })),
        url: { raw: url, host: [baseUrl], path: e.path.replace(/^\//, '').split('/') },
        description: pick(e.description),
      },
    };
    if (e.body) {
      req.request.body = { mode: 'raw', raw: JSON.stringify(e.body.example, null, 2), options: { raw: { language: 'json' } } };
    }
    if (folders[e.group]) folders[e.group].item.push(req);
  }
  return {
    info: { name: registry.meta.title, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    variable: [{ key: 'baseUrl', value: 'https://view.clonesnew.com' }],
    item: Object.values(folders),
  };
}

/** Insomnia v4 export */
function buildInsomnia(baseUrl = 'https://view.clonesnew.com', lang = 'vi') {
  const resources = [{ _id: 'wrk_root', _type: 'workspace', name: registry.meta.title }];
  const groupIds = {};
  policy.publicGroups().forEach((g, i) => {
    const id = 'fld_' + i;
    groupIds[g.id] = id;
    resources.push({ _id: id, _type: 'request_group', parentId: 'wrk_root', name: g.id });
  });
  policy.publicEndpoints().forEach((e, i) => {
    resources.push({
      _id: 'req_' + i,
      _type: 'request',
      parentId: groupIds[e.group] || 'wrk_root',
      name: `${e.method} ${e.path}`,
      method: e.method,
      url: baseUrl + e.path.replace(/\{(\w+)\}/g, ':$1'),
      body: e.body ? { mimeType: 'application/json', text: JSON.stringify(e.body.example, null, 2) } : {},
      headers: (e.headers || []).map((h) => ({ name: h.name, value: h.value })),
    });
  });
  return { _type: 'export', __export_format: 4, __export_source: 'catvnc-gateway', resources };
}

module.exports = { buildOpenAPI, buildPostman, buildInsomnia };
