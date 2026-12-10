/**
 * services/xtouch/xtouch-adapter.js
 * -----------------------------------------------------------------------------
 * XTouchCommandAdapter — chuyển commandId trừu tượng -> API/Lua THẬT của xtouch.
 * Chạy 1 lệnh trên 1 device, trả { data } hoặc THROW lỗi có .code (UNSUPPORTED/BUSY/…).
 * CommandManager lo queue/retry/timeout; adapter chỉ lo "nói chuyện với phone".
 */
'use strict';

const client = require('./xtouch-client');
const registry = require('./command-registry');

// Escape chuỗi để nhét vào Lua "..."
function luaStr(s) { return String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' '); }

// Lua đọc danh sách bundle app -> clipboard
const LUA_APP_LIST = 'local t={} if app and app.bundles then for _,b in ipairs(app.bundles()) do t[#t+1]=(type(b)=="table" and (b.bid or b[1]) or b) end end pasteboard.write(table.concat(t,","))';
// Lua xoá data app theo bundle (đã xác minh: app.data_path + rm -rf)
function luaClearData(bundle) {
  const b = luaStr(bundle);
  return [
    'local bundle="' + b + '"',
    'pcall(function() if app.quit then app.quit(bundle) end end)',
    'pcall(function() if app.close then app.close(bundle) end end)',
    'sys.msleep(700)',
    'local dp=app.data_path and app.data_path(bundle)',
    'if dp and #dp>20 then os.execute(string.format("rm -rf \'%s/Documents\' \'%s/Library\' \'%s/tmp\' \'%s/SystemData\'",dp,dp,dp,dp)) end',
  ].join('\n');
}

// Chạy 1 đoạn Lua ngắn (device.*/sys.*/gps.*) qua /spawn. Retry 1 lần khi BẬN (slot 1 script/lúc).
/**
 * Chạy 1 đoạn Lua ngắn cho các lệnh nút bấm (khoá màn, âm lượng, đèn pin, độ sáng…).
 * Trước đây chỉ /spawn 1 phát:
 *   · máy có ĐÚNG 1 slot script -> bấm 2 nút liên tiếp là nút sau báo "đang bận" oan
 *   · /spawn chỉ báo "đã phóng script", Lua lỗi giữa chừng vẫn coi là THÀNH CÔNG
 *     (gps.fake bị firmware gỡ mà UI vẫn báo OK)
 * luaChecked lo cả hai: chờ máy rảnh + thử lại, và đọc /is_running để biết Lua có lỗi thật không.
 */
async function simpleLua(device, lua, timeoutMs) {
  return client.luaChecked(device, lua, 320);
}

/* HÀNG ĐỢI bấm Home theo TỪNG MÁY.
   iOS hiểu 2 lần bấm Home sát nhau là "mở App Switcher" (y như nút Home vật lý), nên bấm nút
   Home 2 phát trên giao diện thì máy dừng ở màn đa nhiệm — nhìn như lệnh thứ 2 không tới máy.
   Chỉ so mốc thời gian là KHÔNG ĐỦ: 2 request tới CÙNG LÚC cùng đọc mốc cũ rồi cùng bắn.
   Ở đây nối tiếp thành chuỗi: lệnh sau luôn chờ lệnh trước xong + đủ 800ms mới bắn. */
const HOME_AT = new Map();
const HOME_CHAIN = new Map();
const HOME_MIN_GAP = 800;
function homeSlot(key, fn) {
  const prev = HOME_CHAIN.get(key) || Promise.resolve();
  const mine = prev.then(async () => {
    const gap = Date.now() - (HOME_AT.get(key) || 0);
    if (gap < HOME_MIN_GAP) await new Promise((r) => setTimeout(r, HOME_MIN_GAP - gap));
    try { return await fn(); } finally { HOME_AT.set(key, Date.now()); }
  });
  HOME_CHAIN.set(key, mine.then(() => {}, () => {}));   // lỗi cũng không làm đứt chuỗi
  return mine;
}

/* Bật/tắt DỊCH VỤ ĐỊNH VỊ iOS (công tắc trong Cài đặt > Quyền riêng tư > Dịch vụ định vị).
   XXTouch không có hàm device.* cho việc này. [CLLocationManager setLocationServicesEnabled:] chỉ đổi
   bộ nhớ đệm trong tiến trình XXTouch, iOS KHÔNG nhận -> báo thành công giả (đã bắt được lỗi này).
   Cách THẬT: ghi pref com.apple.locationd/LocationServicesEnabledIn8.0 (user mobile) qua CFPreferences,
   báo locationd + khởi động lại nó (launchd tự bật lại), rồi hỏi lại cfprefsd xem đã đúng giá trị chưa.
   Sai -> error() -> luaChecked báo LỖI THẬT. Đã xác minh bằng ảnh Cài đặt trên iOS 15.8.5 & 16.1.2. */
function locationServicesLua(want) {
  const w = want ? 'true' : 'false';
  return [
    "local ffi=require('ffi')",
    "pcall(ffi.cdef,[[ typedef const void* CFTypeRef; typedef const void* CFStringRef; typedef unsigned char Boolean;",
    "  CFStringRef CFStringCreateWithCString(const void*, const char*, unsigned int);",
    "  void CFPreferencesSetValue(CFStringRef, CFTypeRef, CFStringRef, CFStringRef, CFStringRef);",
    "  Boolean CFPreferencesSynchronize(CFStringRef, CFStringRef, CFStringRef);",
    "  CFTypeRef CFPreferencesCopyValue(CFStringRef, CFStringRef, CFStringRef, CFStringRef); Boolean CFBooleanGetValue(CFTypeRef);",
    "  void* dlsym(void*, const char*); unsigned int notify_post(const char*); ]])",
    "local C=ffi.C local RD=ffi.cast('void*',-2)",
    "local function S(s) return C.CFStringCreateWithCString(nil,s,0x08000100) end",
    "local val=ffi.cast('CFTypeRef*',C.dlsym(RD," + (want ? "'kCFBooleanTrue'" : "'kCFBooleanFalse'") + "))[0]",
    "local anyHost=ffi.cast('CFStringRef*',C.dlsym(RD,'kCFPreferencesAnyHost'))[0]",
    "local dom,usr=S('com.apple.locationd'),S('mobile')",
    "local key=S('LocationServicesEnabledIn8.0')",
    "C.CFPreferencesSetValue(key,val,dom,usr,anyHost)",
    "C.CFPreferencesSynchronize(dom,usr,anyHost)",
    "C.notify_post('com.apple.locationd/Prefs')",
    "os.execute('killall -9 locationd')",
    "sys.msleep(800)",
    // Hỏi lại cfprefsd (nơi giữ cấu hình THẬT, Cài đặt cũng đọc ở đây). File plist trên đĩa được ghi trễ vài giây -> không dùng để kiểm.
    "C.CFPreferencesSynchronize(dom,usr,anyHost) local v=C.CFPreferencesCopyValue(key,dom,usr,anyHost) local now=(v~=nil) and (C.CFBooleanGetValue(v)~=0) or false",
    "if now~=" + w + " then error('Đã gửi lệnh nhưng định vị vẫn đang '..(now and 'BẬT' or 'TẮT')) end",
  ].join('\n');
}

/** Chạy 1 command trên 1 device. payload đã được controller validate. */
async function run(commandId, device, payload) {
  const cmd = registry.get(commandId);
  if (!cmd) { const e = new Error('Lệnh không tồn tại'); e.code = 'UNKNOWN_COMMAND'; throw e; }
  if (!cmd.supported) { const e = new Error('Lệnh chưa được hỗ trợ trên thiết bị/API này'); e.code = 'UNSUPPORTED'; throw e; }
  const p = payload || {};

  switch (commandId) {
    case 'screenshot': {
      // Không nhồi ảnh base64 hàng loạt -> trả URL ảnh hiện tại (nhẹ, UI tự tải).
      return { data: { url: '/api/device/snapshot/' + device.id + '?ext=jpg&compress=0.9&zoom=1&t=' + Date.now() } };
    }
    case 'deviceinfo': {
      const info = await client.deviceInfo(device);
      if (!info) { const e = new Error('Không đọc được deviceinfo'); e.code = 'DEVICE_ERROR'; throw e; }
      return { data: info };
    }
    case 'clipboard.get': {
      const text = await client.clipboardRead(device);
      return { data: { text } };
    }
    case 'clipboard.set': {
      await client.clipboardWrite(device, p.text || '');
      return { data: { set: true } };
    }
    case 'clipboard.clear': {
      await client.clipboardWrite(device, '');
      return { data: { cleared: true } };
    }
    case 'text.input': {
      const mode = await client.typeText(device, p.text || '');
      return { data: { mode } }; // 'ok' (gõ thẳng) | 'clipboard' (đã chép, dán tay)
    }
    case 'script.run': {
      let r = await client.spawn(device, p.code || '', 10000);
      if (r.code === 3) {
        // Slot kẹt (script cũ / script vừa crash) -> dừng, CHỜ máy nhả slot rồi chạy lại.
        // Trước đây chỉ chờ cứng 450ms nên máy nhả chậm là báo bận oan.
        try { await client.recycle(device); } catch (_) {}
        await client.waitIdle(device, 3000);
        r = await client.spawn(device, p.code || '', 10000);
      }
      if (r.code === 3) { const e = new Error('Máy vẫn bận sau khi dừng script cũ'); e.code = 'BUSY'; throw e; }
      if (r.code !== 0) { const e = new Error('Chạy Lua thất bại (code ' + r.code + ')'); e.code = 'DEVICE_ERROR'; throw e; }
      return { data: { code: r.code } };
    }
    case 'script.stop': {
      const ok = await client.recycle(device);
      if (ok !== 'ok') { const e = new Error('Dừng script thất bại'); e.code = 'DEVICE_ERROR'; throw e; }
      return { data: { stopped: true } };
    }
    case 'navigation.home': {
      // iOS hiểu HAI lần bấm Home SÁT NHAU là "mở App Switcher" (y như nút Home vật lý).
      // Bấm nút Home 2 phát trên giao diện -> máy dừng ở màn đa nhiệm chứ không về màn chính,
      // nhìn như "lệnh thứ 2 không tới máy". Giãn tối thiểu 800ms giữa 2 lần bấm CHO CÙNG 1 MÁY
      // -> mỗi lần là một cú bấm ĐƠN, máy luôn về màn chính.
      const key = device.host + ':' + (device.http_port || device.port || 46952);
      return homeSlot(key, async () => {
        // Trước đây CHỈ đi WebSocket RC (cổng 46968) -> máy nào không mở cổng đó là nút Home
        // chết hẳn (đo thực tế: phần lớn máy ECONNREFUSED/timeout). Giờ ưu tiên HTTP.
        //   1) POST /api/key/press {"code":"HOME"}  — cổng 46952 luôn mở, KHÔNG chiếm slot script
        //   2) WebSocket RC — cho máy đời cũ chưa có route /api/key/press
        //   3) Lua device.home_tap() qua /spawn — chốt chặn cuối (chỉ được khi máy rảnh)
        let last = null;
        try { const k = await client.keyPress(device, 'HOME', 5000); if (k.ok) return { data: { home: true, via: 'key-api' } }; last = new Error('key/press HTTP ' + k.status); }
        catch (e) { last = e; }
        try { await client.rcSend(device, { mode: 'home' }, 4000); return { data: { home: true, via: 'rc-ws' } }; }
        catch (e) { last = e; }
        const r = await client.spawn(device, 'device.home_tap()', 5000);
        if (r.code === 3) { const e = new Error('Máy đang chạy script và không nhận lệnh Home qua HTTP/WS'); e.code = 'BUSY'; throw e; }
        if (r.code !== 0) { const e = new Error('Không bấm được Home' + (last ? ' (' + last.message + ')' : '')); e.code = 'DEVICE_ERROR'; throw e; }
        return { data: { home: true, via: 'lua' } };
      });
    }
    case 'app.list': {
      await client.waitIdle(device, 2000);          // chờ slot script rảnh -> hết báo bận oan
      const raw = await client.spawnRead(device, LUA_APP_LIST, 700);
      const bundles = String(raw || '').split(',').map((s) => s.trim()).filter(Boolean);
      return { data: { bundles } };
    }
    case 'app.open': {
      if (!p.bundle) { const e = new Error('Thiếu bundle id'); e.code = 'INVALID_PAYLOAD'; throw e; }
      const lua = 'local b="' + luaStr(p.bundle) + '" if app.run then app.run(b) elseif app.launch then app.launch(b) elseif app.open then app.open(b) end';
      await simpleLua(device, lua);
      return { data: { opened: p.bundle } };
    }
    case 'app.close': {
      if (!p.bundle) { const e = new Error('Thiếu bundle id'); e.code = 'INVALID_PAYLOAD'; throw e; }
      const lua = 'local b="' + luaStr(p.bundle) + '" pcall(function() if app.quit then app.quit(b) end end) pcall(function() if app.close then app.close(b) end end)';
      await simpleLua(device, lua);
      return { data: { closed: p.bundle } };
    }
    case 'app.clearData': {
      if (!p.bundle) { const e = new Error('Thiếu bundle id'); e.code = 'INVALID_PAYLOAD'; throw e; }
      await client.luaChecked(device, luaClearData(p.bundle), 900);
      return { data: { cleared: p.bundle } };
    }
    case 'script.runFile': {
      // Chạy THẲNG file .lua đã có sẵn trên máy — đúng 2 bước mà XXTouch LAN Control dùng:
      //   PUT /api/script/selected  (body = tên file, tương đối trong thư mục scripts)
      //   POST /api/script/run
      // Hơn script.run (đẩy nguyên nội dung qua /spawn): require/dofile file anh em vẫn chạy
      // (script nằm đúng thư mục thật), và không phải bắn cả trăm KB cho từng máy.
      // Phone giải nén ZIP đồng bộ PHẲNG vào lua/scripts nên chỉ lấy TÊN FILE, bỏ thư mục.
      // LUÔN CHẠY BẢN MỚI NHẤT: trước đây chỉ upload khi máy CHƯA có file (404); máy đã có bản cũ thì
      // chạy luôn bản cũ, admin phải bấm "Gửi file" trước rồi mới "Chạy" — hai thao tác cho một việc.
      // Nay so md5 bản trên server với bản trên máy: KHÁC -> ghi qua file API (PUT /api/file, không
      // chiếm slot script) rồi mới chọn + chạy; GIỐNG -> khỏi gửi (tiết kiệm băng thông, 1 GET md5).
      // Máy đời cũ không có file API -> lùi về ghi qua /spawn hoặc chạy INLINE như trước.
      const luaFiles = require('../lua-files');
      const crypto = require('crypto');
      const name = String(p.path || '').split('/').pop().trim();
      if (!name) { const e = new Error('Thiếu tên file Lua'); e.code = 'INVALID_PAYLOAD'; throw e; }
      const wait = (ms) => new Promise((s) => setTimeout(s, ms));
      const selectFile = () => client.httpReq(device, 'PUT', '/api/script/selected', name, {}, 5000);
      const selOk = (r) => r.status === 204 || r.status === 200;
      // Chạy bản mới = thay script cũ: máy đang bận thì DỪNG script cũ rồi chạy lại 1 lần (không dừng oan khi máy rảnh)
      const runSelected = async () => {
        let run = await client.httpReq(device, 'POST', '/api/script/run', '', {}, 5000);
        if (!selOk(run)) {
          try { await client.recycle(device); } catch (_) {}
          await wait(350);
          run = await client.httpReq(device, 'POST', '/api/script/run', '', {}, 5000);
        }
        if (!selOk(run)) { const e = new Error('Không chạy được file (HTTP ' + run.status + ')'); e.code = 'DEVICE_ERROR'; throw e; }
      };

      let f = null; try { f = luaFiles.readFile(p.path); } catch (_) {}
      // 1) Đồng bộ bản mới nhất qua file API (không đụng script đang chạy)
      let synced = null;   // 'same' = máy đã có đúng bản | 'file-api' = vừa gửi | null = không gửi được qua file API
      if (f && f.content) {
        const want = crypto.createHash('md5').update(f.content).digest('hex');
        const have = await client.fileMd5(device, name);
        if (have === want) synced = 'same';
        else if (await client.uploadFile(device, name, f.content)) {
          const v = await client.fileMd5(device, name);
          if (v === want || v === null) synced = 'file-api';   // máy cũ không có md5 API -> tin PUT 204
        }
      }
      // 2) Chọn file rồi chạy
      let sel = await selectFile();
      if (selOk(sel)) { await runSelected(); return { data: { ran: name, mode: 'file', synced, uploaded: synced === 'file-api' } }; }
      if (sel.status !== 404) { const e = new Error('Không chọn được file (HTTP ' + sel.status + ')'); e.code = 'DEVICE_ERROR'; throw e; }

      // 3) Máy CHƯA có file và không nhận file API -> ghi qua Lua (/spawn), phải dọn slot trước
      if (!f || !f.content) { const e = new Error('Máy chưa có "' + name + '" và server không có file để upload'); e.code = 'DEVICE_ERROR'; throw e; }
      try { await client.recycle(device); } catch (_) {}      // DỌN slot trước (chạy script mới = thay script cũ) -> hết "busy" giả
      await wait(350);
      let uploaded = false;
      if (f.content.length <= 150 * 1024) {                    // file vừa phải -> thử ghi lên phone
        let wc = await client.writeScriptFile(device, name, f.content);
        if (wc === 3) { try { await client.recycle(device); } catch (_) {} await wait(400); wc = await client.writeScriptFile(device, name, f.content); } // slot kẹt -> dừng rồi ghi lại
        await wait(250);                                       // chờ ghi xong rồi chọn lại
        sel = await selectFile();
        uploaded = selOk(sel);
      }
      if (uploaded) { await runSelected(); return { data: { ran: name, uploaded: true, mode: 'file', synced: 'spawn' } }; }
      // Không đưa được file lên đúng chỗ -> chạy INLINE nội dung file (busy -> dừng script cũ rồi thử lại 1 lần)
      let r = await client.spawn(device, f.content.toString('utf8'), 10000);
      if (r.code === 3) { try { await client.recycle(device); } catch (_) {} await wait(400); r = await client.spawn(device, f.content.toString('utf8'), 10000); }
      if (r.code === 3) { const e = new Error('Máy vẫn bận sau khi dừng script cũ (thử Dừng script rồi chạy lại)'); e.code = 'BUSY'; throw e; }
      if (r.code !== 0) { const e = new Error('Chạy Lua thất bại (code ' + r.code + ')'); e.code = 'DEVICE_ERROR'; throw e; }
      return { data: { ran: name, uploaded: false, mode: 'inline' } };
    }
    case 'script.pushFile': {
      // GỬI file .lua xuống máy — KHÔNG chạy gì cả. Đây là lối thoát cho tình huống máy ĐANG BẬN
      // chạy code XTouch: script.runFile sẽ báo 'busy', còn cái này chỉ đẩy file mới vào kho scripts,
      // script đang chạy KHÔNG bị dừng.
      //   · Ghi: PUT /api/file?path=lua/scripts/<tên>  — route file API, KHÔNG chiếm slot script
      //     (đã xác minh trên máy thật: /spawn trả code 3 'A script is running already' mà PUT vẫn 204).
      //   · Xác minh: GET /api/file/md5?path=… so với md5 file gốc trên server — không side effect,
      //     KHÔNG đổi 'file đang chọn' của máy (khác runFile).
      //   · Máy đời cũ không có file API -> lùi về ghi qua /spawn (chỉ được khi máy rảnh).
      const luaFiles = require('../lua-files');
      const crypto = require('crypto');
      const name = String(p.path || '').split('/').pop().trim();
      if (!name) { const e = new Error('Thiếu tên file Lua'); e.code = 'INVALID_PAYLOAD'; throw e; }
      let f = null; try { f = luaFiles.readFile(p.path); } catch (_) {}
      if (!f || !f.content) { const e = new Error('Server không có "' + name + '" trong Lua Files'); e.code = 'DEVICE_ERROR'; throw e; }
      const want = crypto.createHash('md5').update(f.content).digest('hex');
      const ok = async () => (await client.fileMd5(device, name)) === want;

      if (await client.uploadFile(device, name, f.content)) {
        if (await ok()) return { data: { pushed: name, size: f.size, via: 'file-api' } };
      }
      // Không có file API (hoặc md5 không khớp) -> ghi bằng Lua io.open qua /spawn
      if (f.content.length > 150 * 1024) { const e = new Error('Máy không nhận file API và file quá lớn (>150KB) để ghi qua Lua'); e.code = 'DEVICE_ERROR'; throw e; }
      const wc = await client.writeScriptFile(device, name, f.content);
      if (wc === 3) { const e = new Error('Máy đang bận và không nhận file API — Dừng script rồi Gửi lại'); e.code = 'BUSY'; throw e; }
      await new Promise((r) => setTimeout(r, 300));
      // Máy cũ có thể không có /api/file/md5 -> md5 trả null: lúc đó xác minh bằng PUT /api/script/selected
      const md5 = await client.fileMd5(device, name);
      if (md5 === want) return { data: { pushed: name, size: f.size, via: 'spawn' } };
      if (md5 === null) {
        const sel2 = await client.httpReq(device, 'PUT', '/api/script/selected', name, {}, 5000);
        if (sel2.status === 204 || sel2.status === 200) return { data: { pushed: name, size: f.size, via: 'spawn' } };
      }
      const e2 = new Error('Đã ghi nhưng máy không xác nhận có file'); e2.code = 'DEVICE_ERROR'; throw e2;
    }
    case 'navigation.appSwitcher': { await simpleLua(device, 'device.home_double_tap()'); return { data: { ok: true } }; }
    case 'power.lock': { await simpleLua(device, 'device.lock_screen()'); return { data: { locked: true } }; }
    case 'power.wake': { await simpleLua(device, 'device.unlock_screen()'); return { data: { awake: true } }; }
    case 'power.restart': { try { await client.spawn(device, 'sys.reboot()', 3000); } catch (e) {} return { data: { restarting: true } }; } // máy reboot -> response có thể không về
    case 'power.respring': {
      // Respring = khởi động lại SpringBoard (giao diện iOS), KHÔNG reboot cả máy.
      // Dùng ĐÚNG route mà XXTouch LAN Control gọi: POST /api/system/respring (bin/open-http-router.lua).
      // Hơn hẳn cách chạy Lua qua /spawn: KHÔNG chiếm slot script -> máy đang chạy script vẫn respring được.
      // Router chỉ nhận POST (method khác -> 405) và trả 204 rỗng khi nhận lệnh.
      const r = await client.httpReq(device, 'POST', '/api/system/respring', '', {}, 5000);
      if (r.status !== 204 && r.status !== 200) {
        const e = new Error('Máy từ chối respring (HTTP ' + r.status + ')'); e.code = 'DEVICE_ERROR'; throw e;
      }
      return { data: { respringing: true } };
    }
    case 'volume.up': { await simpleLua(device, 'device.set_volume(math.min(1,(device.volume() or 0)+0.15))'); return { data: { vol: 'up' } }; }
    case 'volume.down': { await simpleLua(device, 'device.set_volume(math.max(0,(device.volume() or 0)-0.15))'); return { data: { vol: 'down' } }; }
    case 'device.vibrate': { await simpleLua(device, 'device.vibrator()'); return { data: { ok: true } }; }
    case 'device.flashOn': { await simpleLua(device, 'device.flash_on()'); return { data: { ok: true } }; }
    case 'device.flashOff': { await simpleLua(device, 'device.flash_off()'); return { data: { ok: true } }; }
    case 'device.wifiOn': { await simpleLua(device, 'device.wifi_on()'); return { data: { ok: true } }; }
    case 'device.wifiOff': { await simpleLua(device, 'device.wifi_off()'); return { data: { ok: true } }; }
    case 'device.airplaneOn': { await simpleLua(device, 'device.turn_on_airplane()'); return { data: { ok: true } }; }
    case 'device.airplaneOff': { await simpleLua(device, 'device.turn_off_airplane()'); return { data: { ok: true } }; }
    case 'device.bluetoothOn': { await simpleLua(device, 'device.turn_on_bluetooth()'); return { data: { ok: true } }; }
    case 'device.bluetoothOff': { await simpleLua(device, 'device.turn_off_bluetooth()'); return { data: { ok: true } }; }
    case 'device.autolockOff': {
      // 0 = không bao giờ tự khoá. Máy chạy script cả ngày mà iOS tự khoá thì màn đen,
      // lưới chỉ thấy ảnh đen 2.7KB — đây là nguyên nhân hay gặp nhất của "phone bị đen màn".
      await simpleLua(device, 'device.set_autolock_time(0)');
      return { data: { autolock: 'off' } };
    }
    case 'device.autolockOn': {
      await simpleLua(device, 'device.set_autolock_time(120)');
      return { data: { autolock: 120 } };
    }
    case 'device.brightness': {
      // Nhận CẢ HAI cách gõ: 0..1 (0.8) và 0..100 (80). Bảng lệnh ghi "0–100", cửa sổ 1 máy ghi
      // "0..1" -> gõ đúng nhãn này thì lỗi ở nhãn kia. Quy ước: >1 hiểu là phần trăm.
      let lv = parseFloat(p.level);
      if (!isFinite(lv) || lv < 0 || lv > 100) { const e = new Error('Độ sáng phải 0–100 (hoặc 0–1)'); e.code = 'INVALID_PAYLOAD'; throw e; }
      if (lv > 1) lv = lv / 100;
      lv = Math.round(lv * 100) / 100;
      await simpleLua(device, 'device.set_brightness(' + lv + ')');
      return { data: { level: lv, percent: Math.round(lv * 100) } };
    }
    case 'location.set': {
      const lat = parseFloat(p.lat), lng = parseFloat(p.lng);
      if (!isFinite(lat) || !isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) { const e = new Error('lat/lng không hợp lệ'); e.code = 'INVALID_PAYLOAD'; throw e; }
      await simpleLua(device, 'gps.fake(' + lat + ',' + lng + ')'); return { data: { lat, lng } };
    }
    case 'location.clear': { await simpleLua(device, 'gps.clear()'); return { data: { cleared: true } }; }
    case 'location.servicesOn':
    case 'location.servicesOff': {
      const want = commandId === 'location.servicesOn';
      await client.luaChecked(device, locationServicesLua(want), 2200); // script ~1s -> chờ 2.2s mới đọc kết quả (simpleLua cố định 320ms, quá sớm)
      return { data: { locationServices: want ? 'on' : 'off' } };
    }
    default: { const e = new Error('Adapter chưa cài lệnh này'); e.code = 'UNSUPPORTED'; throw e; }
  }
}

module.exports = { run };
