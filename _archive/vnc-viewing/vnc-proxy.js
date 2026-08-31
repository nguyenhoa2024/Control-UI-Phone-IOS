/**
 * services/vnc-proxy.js
 * -----------------------------------------------------------------------------
 * Cầu nối RFB-aware giữa trình duyệt (noVNC / WebSocket) và CatVNC (TCP) trên iPhone.
 *
 * Điểm mấu chốt về BẢO MẬT:
 *   - Proxy đóng vai TRÌNH KHÁCH (client) với iPhone: tự thực hiện VNC Authentication
 *     bằng Password VNC lưu ở server. => Trình duyệt KHÔNG BAO GIỜ thấy Password VNC.
 *   - Proxy đóng vai MÁY CHỦ (server) với trình duyệt: chỉ chào kiểu bảo mật "None".
 *     => noVNC kết nối thẳng, không cần nhập mật khẩu VNC.
 *   - Trình duyệt chỉ nói chuyện với Gateway; không biết IP/Port/Password của iPhone.
 *
 * View-Only: khi bật, lọc bỏ các message nhập liệu (KeyEvent/PointerEvent/CutText)
 * theo chiều trình duyệt -> iPhone ngay tại server.
 */
'use strict';

const net = require('net');
const { desEncryptBlock } = require('./des');

/* -------------------- Bộ đọc byte theo yêu cầu (readExactly) -------------------- */
class BufferedReader {
  constructor() {
    this.chunks = [];
    this.length = 0;
    this.waiters = [];
    this.ended = false;
    this.error = null;
  }
  push(buf) {
    if (!buf || !buf.length) return;
    this.chunks.push(buf);
    this.length += buf.length;
    this._pump();
  }
  end(err) { this.ended = true; this.error = err || null; this._pump(); }
  _pump() {
    while (this.waiters.length) {
      const w = this.waiters[0];
      if (this.length >= w.n) { this.waiters.shift(); w.resolve(this._take(w.n)); }
      else if (this.ended) { this.waiters.shift(); w.reject(this.error || new Error('stream_ended')); }
      else break;
    }
  }
  _take(n) {
    const out = Buffer.allocUnsafe(n);
    let off = 0;
    while (off < n) {
      const c = this.chunks[0];
      const need = n - off;
      if (c.length <= need) { c.copy(out, off); off += c.length; this.length -= c.length; this.chunks.shift(); }
      else { c.copy(out, off, 0, need); this.chunks[0] = c.subarray(need); this.length -= need; off += need; }
    }
    return out;
  }
  read(n) { return new Promise((resolve, reject) => { this.waiters.push({ n, resolve, reject }); this._pump(); }); }
  drainAll() { return this.length ? this._take(this.length) : Buffer.alloc(0); }
}

/* -------------------- DES cho VNC Authentication -------------------- */
/**
 * Mã hóa 16 byte challenge theo chuẩn VNC (DES-ECB, key là password đảo bit từng byte).
 */
function vncEncryptChallenge(password, challenge) {
  const key = Buffer.alloc(8, 0);
  const pw = Buffer.from(String(password || ''), 'latin1');
  for (let i = 0; i < 8; i++) {
    const b = i < pw.length ? pw[i] : 0;
    let r = 0;
    for (let j = 0; j < 8; j++) r |= ((b >> j) & 1) << (7 - j); // đảo bit
    key[i] = r;
  }
  // VNC challenge = 16 byte = 2 khối DES-ECB độc lập
  const b1 = desEncryptBlock(key, challenge.subarray(0, 8));
  const b2 = desEncryptBlock(key, challenge.subarray(8, 16));
  return Buffer.concat([b1, b2]);
}

/* -------------------- Bộ lọc message client->server (view-only) -------------------- */
/**
 * Tạo bộ lọc message theo chiều trình duyệt -> iPhone.
 * viewOnly=true: chặn KeyEvent(4), PointerEvent(5), ClientCutText(6).
 * Luôn cho qua SetPixelFormat(0), SetEncodings(2), FramebufferUpdateRequest(3).
 */
function makeClientFilter(viewOnly, writeToServer) {
  let buf = Buffer.alloc(0);
  return function feed(chunk) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length) {
      const type = buf[0];
      let msgLen = 0;
      switch (type) {
        case 0: msgLen = 20; break;                                   // SetPixelFormat
        case 2:                                                        // SetEncodings
          if (buf.length < 4) return;
          msgLen = 4 + 4 * buf.readUInt16BE(2); break;
        case 3: msgLen = 10; break;                                   // FramebufferUpdateRequest
        case 4: msgLen = 8; break;                                    // KeyEvent
        case 5: msgLen = 6; break;                                    // PointerEvent
        case 6:                                                        // ClientCutText
          if (buf.length < 8) return;
          msgLen = 8 + buf.readUInt32BE(4); break;
        default:
          // Message lạ: chuyển thẳng phần còn lại để tránh lệch khung.
          writeToServer(buf); buf = Buffer.alloc(0); return;
      }
      if (buf.length < msgLen) return; // chờ đủ byte
      const msg = buf.subarray(0, msgLen);
      buf = buf.subarray(msgLen);
      const isInput = (type === 4 || type === 5 || type === 6);
      if (!(viewOnly && isInput)) writeToServer(Buffer.from(msg));
    }
  };
}

function toBuf(d) {
  if (Buffer.isBuffer(d)) return d;
  if (Array.isArray(d)) return Buffer.concat(d);
  return Buffer.from(d);
}

/* ============================== BRIDGE ============================== */
/**
 * Thiết lập cầu nối cho một phiên xem.
 * @param {object} opts
 *   ws           : WebSocket (thư viện `ws`) đã mở với trình duyệt
 *   device       : { host, port }
 *   vncPassword  : mật khẩu VNC (đã giải mã)
 *   viewOnly     : boolean
 *   handshakeTimeout : ms (mặc định 8000)
 * @returns {Promise<{close:Function}>}
 */
function bridge(opts) {
  const { ws, device, vncPassword, viewOnly = true } = opts;
  const handshakeTimeout = opts.handshakeTimeout || 8000;

  return new Promise((resolve, reject) => {
    let mode = 'handshake';
    let closed = false;

    const tcp = net.connect({ host: device.host, port: Number(device.port) });
    tcp.setNoDelay(true);

    const wsReader = new BufferedReader();
    const tcpReader = new BufferedReader();

    const clientFilter = makeClientFilter(viewOnly, (b) => { try { tcp.write(b); } catch (_) {} });
    const forwardToBrowser = (b) => { try { ws.send(b, { binary: true }); } catch (_) {} };

    function cleanup(reason) {
      if (closed) return;
      closed = true;
      try { tcp.destroy(); } catch (_) {}
      try { ws.close(); } catch (_) {}
      if (typeof opts.onClose === 'function') opts.onClose(reason);
    }

    // Nguồn dữ liệu: ở handshake đẩy vào reader; ở pipe thì chuyển thẳng.
    ws.on('message', (d) => {
      const b = toBuf(d);
      if (mode === 'pipe') clientFilter(b); else wsReader.push(b);
    });
    ws.on('close', () => { wsReader.end(); cleanup('ws_close'); });
    ws.on('error', (e) => { wsReader.end(e); cleanup('ws_error'); });

    tcp.on('data', (d) => {
      if (mode === 'pipe') forwardToBrowser(d); else tcpReader.push(d);
    });
    tcp.on('close', () => { tcpReader.end(); cleanup('tcp_close'); });
    tcp.on('error', (e) => { tcpReader.end(e); cleanup('tcp_error'); reject(e); });

    const hsTimer = setTimeout(() => {
      cleanup('handshake_timeout');
      reject(new Error('handshake_timeout'));
    }, handshakeTimeout);

    const DBG = process.env.VNC_DEBUG ? (m) => console.error('[vnc-dbg]', m) : () => {};
    tcp.once('connect', async () => {
      try {
        DBG('tcp connected to ' + device.host + ':' + device.port);
        /* ---------- Bắt tay phía iPhone (proxy = client) ---------- */
        const serverPV = await tcpReader.read(12);            // "RFB 003.00x\n"
        DBG('got server version: ' + serverPV.toString('ascii').trim());
        const minor = parseInt(serverPV.toString('ascii').slice(8, 11), 10) || 3;
        const useMinor = Math.min(8, minor);
        tcp.write(Buffer.from(`RFB 003.${String(useMinor).padStart(3, '0')}\n`, 'ascii'));

        if (useMinor >= 7) {
          const nTypes = (await tcpReader.read(1))[0];
          DBG('nTypes=' + nTypes);
          if (nTypes === 0) {
            const rlen = (await tcpReader.read(4)).readUInt32BE(0);
            const reason = (await tcpReader.read(rlen)).toString('utf8');
            throw new Error('VNC server từ chối: ' + reason);
          }
          const types = await tcpReader.read(nTypes);
          DBG('types=' + Array.from(types));
          let chosen = types.includes(2) ? 2 : (types.includes(1) ? 1 : types[0]);
          tcp.write(Buffer.from([chosen]));
          DBG('chose ' + chosen);
          if (chosen === 2) {
            const challenge = await tcpReader.read(16);
            DBG('got challenge, sending DES response');
            tcp.write(vncEncryptChallenge(vncPassword, challenge));
          }
          const sr = (await tcpReader.read(4)).readUInt32BE(0);
          DBG('iPhone SecurityResult=' + sr);
          if (sr !== 0) {
            let reason = 'auth_failed';
            if (useMinor >= 8) {
              const rlen = (await tcpReader.read(4)).readUInt32BE(0);
              reason = (await tcpReader.read(rlen)).toString('utf8');
            }
            throw new Error('VNC auth thất bại: ' + reason);
          }
        } else {
          // RFB 3.3: server quy định 1 kiểu bảo mật (4 byte)
          const secType = (await tcpReader.read(4)).readUInt32BE(0);
          if (secType === 0) {
            const rlen = (await tcpReader.read(4)).readUInt32BE(0);
            const reason = (await tcpReader.read(rlen)).toString('utf8');
            throw new Error('VNC server từ chối: ' + reason);
          }
          if (secType === 2) {
            const challenge = await tcpReader.read(16);
            tcp.write(vncEncryptChallenge(vncPassword, challenge));
            const sr = (await tcpReader.read(4)).readUInt32BE(0);
            if (sr !== 0) throw new Error('VNC auth thất bại');
          }
        }

        /* ---------- Bắt tay phía trình duyệt (proxy = server, chào None) ---------- */
        DBG('iPhone handshake done -> starting browser handshake');
        forwardToBrowser(Buffer.from('RFB 003.008\n', 'ascii'));
        await wsReader.read(12);                              // ProtocolVersion của noVNC
        DBG('got browser version');
        forwardToBrowser(Buffer.from([1, 1]));               // 1 kiểu bảo mật: None(1)
        await wsReader.read(1);                               // noVNC chọn (kỳ vọng =1)
        DBG('browser chose security');
        forwardToBrowser(Buffer.from([0, 0, 0, 0]));         // SecurityResult = OK

        /* ---------- ClientInit -> iPhone, rồi chuyển sang chế độ pipe ---------- */
        const clientInit = await wsReader.read(1);            // shared-flag
        DBG('got ClientInit -> pipe mode');
        tcp.write(clientInit);

        clearTimeout(hsTimer);
        mode = 'pipe';
        // Xả các byte đã đệm sẵn (ServerInit từ iPhone, message tiếp theo từ noVNC)
        const leftServer = tcpReader.drainAll();
        if (leftServer.length) forwardToBrowser(leftServer);
        const leftClient = wsReader.drainAll();
        if (leftClient.length) clientFilter(leftClient);

        resolve({ close: () => cleanup('manual') });
      } catch (err) {
        clearTimeout(hsTimer);
        cleanup('handshake_error');
        reject(err);
      }
    });
  });
}

module.exports = { bridge, vncEncryptChallenge };
