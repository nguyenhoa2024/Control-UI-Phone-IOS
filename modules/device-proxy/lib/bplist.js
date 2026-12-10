/**
 * modules/device-proxy/lib/bplist.js
 * -----------------------------------------------------------------------------
 * Bộ đọc binary plist (bplist00) tối giản + giải NSKeyedArchiver.
 * Dùng để XÁC MINH cấu hình Shadowrocket: file AppGroup/<uuid>/ServerManager là
 * NSKeyedArchiver chứa mảng DLWServer {host, port, type, user, password, title, uuid…}.
 * Chỉ đọc — không bao giờ ghi plist.
 */
'use strict';

function parse(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 40 || buf.slice(0, 8).toString() !== 'bplist00') {
    throw new Error('NOT_BPLIST');
  }
  const t = buf.length - 32;
  const offSize = buf[t + 6];
  const refSize = buf[t + 7];
  const num = Number(buf.readBigUInt64BE(t + 8));
  const top = Number(buf.readBigUInt64BE(t + 16));
  const otOff = Number(buf.readBigUInt64BE(t + 24));
  if (num > 200000 || otOff >= buf.length) throw new Error('BPLIST_CORRUPT');
  const rdInt = (o, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + buf[o + i]; return v; };
  const offs = [];
  for (let i = 0; i < num; i++) offs.push(rdInt(otOff + i * offSize, offSize));
  const cache = new Map();

  function obj(r, depth) {
    if (depth > 64) throw new Error('BPLIST_DEPTH');
    if (cache.has(r)) return cache.get(r);
    const o = offs[r];
    const m = buf[o];
    const hi = m >> 4;
    const lo = m & 15;
    const len = () => {
      if (lo !== 15) return [lo, o + 1];
      const n = 1 << (buf[o + 1] & 15);
      return [rdInt(o + 2, n), o + 2 + n];
    };
    let v;
    switch (hi) {
      case 0: v = lo === 8 ? false : lo === 9 ? true : null; break;
      case 1: { const n = 1 << lo; v = n === 8 ? Number(buf.readBigInt64BE(o + 1)) : rdInt(o + 1, n); break; }
      case 2: v = lo === 2 ? buf.readFloatBE(o + 1) : buf.readDoubleBE(o + 1); break;
      case 3: v = { $date: buf.readDoubleBE(o + 1) }; break;
      case 4: { const [l, s] = len(); v = buf.slice(s, s + l); break; }
      case 5: { const [l, s] = len(); v = buf.slice(s, s + l).toString('latin1'); break; }
      case 6: { const [l, s] = len(); const b = Buffer.from(buf.slice(s, s + l * 2)); b.swap16(); v = b.toString('utf16le'); break; }
      case 8: v = { UID: rdInt(o + 1, lo + 1) }; break;
      case 10: {
        const [l, s] = len(); v = []; cache.set(r, v);
        for (let i = 0; i < l; i++) v.push(obj(rdInt(s + i * refSize, refSize), depth + 1));
        return v;
      }
      case 13: {
        const [l, s] = len(); v = {}; cache.set(r, v);
        for (let i = 0; i < l; i++) {
          v[obj(rdInt(s + i * refSize, refSize), depth + 1)] = obj(rdInt(s + (l + i) * refSize, refSize), depth + 1);
        }
        return v;
      }
      default: v = null;
    }
    cache.set(r, v);
    return v;
  }
  return obj(top, 0);
}

/** Giải NSKeyedArchiver ($objects/$top) -> cây JS thuần. */
function unarchive(root) {
  if (!root || !root.$objects) return root;
  const objs = root.$objects;
  const seen = new Map();
  function res(x) {
    if (x && typeof x === 'object' && 'UID' in x && Object.keys(x).length === 1) return res(objs[x.UID]);
    if (x === '$null') return null;
    if (Array.isArray(x)) return x.map(res);
    if (x && typeof x === 'object' && !Buffer.isBuffer(x)) {
      if (seen.has(x)) return seen.get(x);
      if (x['NS.objects'] && x['NS.keys']) {
        const o = {}; seen.set(x, o);
        x['NS.keys'].forEach((k, i) => { o[res(k)] = res(x['NS.objects'][i]); });
        return o;
      }
      if (x['NS.objects']) { const a = []; seen.set(x, a); x['NS.objects'].forEach((e) => a.push(res(e))); return a; }
      if ('NS.string' in x) return x['NS.string'];
      const o = {}; seen.set(x, o);
      for (const k of Object.keys(x)) {
        if (k === '$class') { const c = res(x[k]); o.$class = c && c.$classname; } else o[k] = res(x[k]);
      }
      return o;
    }
    return x;
  }
  const t = root.$top || {};
  return res(t.root || Object.values(t)[0]);
}

/** Tiện ích: base64 -> danh sách server Shadowrocket (mảng). */
function shadowrocketServers(b64) {
  const buf = Buffer.from(String(b64 || '').replace(/\s+/g, ''), 'base64');
  const v = unarchive(parse(buf));
  return Array.isArray(v) ? v : [];
}

module.exports = { parse, unarchive, shadowrocketServers };
