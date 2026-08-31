--main_2 XXTE XXTOUCH  —  BẢN TỐI ƯU (fix bug / giảm lag / tăng chính xác / chống crash)
--
-- ✅ MỌI hàm public giữ NGUYÊN tên và NGUYÊN kiểu trả về so với bản cũ.
--    (bản gốc được giữ ở main_2.lua.bak)
--
-- ── FIX GỌI SAI API (theo docs xxtou.ch / xxtouch.app) ──────────────────
--  1. screen.ocr_text: dạng positional là (left,top,right,bottom[,level,timeout]).
--     Tham số thứ 5 là RECOGNITION LEVEL (số), KHÔNG phải ngôn ngữ.
--     Bản cũ gọi screen.ocr_text(x1,y1,x2,y2,"ja-JP") → ngôn ngữ KHÔNG HỀ được áp
--     dụng, Vision luôn chạy mặc định en-US → tìm chữ Nhật/Hàn/Việt hay trượt.
--     → Giờ dùng dạng BẢNG chuẩn: screen.ocr_text{left=,top=,right=,bottom=,
--       languages={...}, level=, timeout=} và quét 1 PASS với cả list ngôn ngữ.
--  2. touch.move(finger_id, x, y) cần finger_id. m.keoxuong_random gọi
--     touch.move(x, y_end) → thiếu tham số. → Dùng dạng object touch.on():move():off().
--  3. sys.toast(content[, orientation]) — tham số 2 là HƯỚNG XOAY, không phải
--     thời lượng. m.wait_text truyền 2 → toast bị xoay. → Bỏ tham số đó.
--
-- ── HIỆU NĂNG ───────────────────────────────────────────────────────────
--  • _ft_removeTone: 67 lượt gsub/lần → 1 lượt (bảng hoist ra hằng module).
--  • _ft_callOCR: tối đa 14 lần OCR/lần scan → thường 1 lần (1 pass đa ngôn ngữ
--    + nhớ signature đã trúng).
--  • _ft_findClickPos: bỏ O(n²) lần normalize (normalize trước 1 lần/item).
--  • findColorAndClick: screen.keep()/unkeep() → đọc framebuffer 1 lần thay vì
--    ~40.000 lần cho vùng full màn.
--  • image.load_file được cache (bản cũ đọc + decode lại mỗi lần gọi, không giải phóng).
--  • Cache: screen.size, device name, chuỗi đã normalize, vùng đã tìm thấy.
--
-- ── CHỐNG CRASH ─────────────────────────────────────────────────────────
--  • nLog có fallback (thiếu nLog global không còn làm chết script).
--  • pcall cho toàn bộ lời gọi API hệ thống + luôn nhả touch khi lỗi giữa chừng.
--  • Thread toast không còn chết âm thầm; HTTP có timeout.
--
-- ── FIX BUG LOGIC ───────────────────────────────────────────────────────
--  • m.atrim: pattern "[%z...]" — Lua 5.3 bỏ lớp %z nên %z khớp CHỮ 'z'
--    → bản cũ ĂN MẤT chữ z trong chuỗi. Đổi sang "[\0-\31]".
--  • Send_LOCAL: escape JSON thiếu \ và xuống dòng → body hỏng.
--  • readPlistKey / splitString: dữ liệu nội suy vào pattern chưa escape.
--  • _ftCache so vùng bằng địa chỉ table → không bao giờ trúng (code chết).
--  • Toạ độ click tính theo BYTE → lệch với chữ Nhật/Việt. Đổi sang SỐ KÝ TỰ.
--  • math.randomseed gọi trong wipeFBClean → 2 lần/giây ra tên máy trùng nhau.
-- ─────────────────────────────────────────────────────────────────────────

local m = {}

-- ═════════════════════════════════════════════════════════════════════════
--  HẠ TẦNG CHUNG
-- ═════════════════════════════════════════════════════════════════════════

-- Kiểm tra t[k] có phải function không mà KHÔNG crash nếu t là nil/userdata lạ.
local function _isfn(t, k)
    if t == nil then return false end
    local ok, v = pcall(function() return t[k] end)
    return ok and type(v) == "function"
end

-- nLog do file chính định nghĩa (global). Bản cũ gọi thẳng → môi trường nào
-- thiếu nLog là crash NGAY. Wrapper: resolve 1 lần, thiếu thì rơi về sys.log,
-- và bọc pcall vì ghi log KHÔNG BAO GIỜ được phép làm chết automation.
local _nlog_fn
local function nLog(msg)
    if _nlog_fn == nil then
        local g = rawget(_G, "nLog")
        if type(g) == "function" then
            _nlog_fn = g
        elseif _isfn(sys, "log") then
            _nlog_fn = sys.log
        else
            _nlog_fn = false
        end
    end
    if _nlog_fn then pcall(_nlog_fn, msg) end
end

-- Seed 1 LẦN lúc load module. Bản cũ seed trong m.wipeFBClean → gọi 2 lần trong
-- cùng 1 giây thì os.time() giống nhau → math.random ra dãy TRÙNG (tên máy trùng).
pcall(function()
    math.randomseed((os.time() % 1000000) * 977 + math.floor((os.clock() * 1000) % 977))
    math.random(); math.random(); math.random()
end)

-- Escape dữ liệu trước khi nội suy vào Lua pattern (tránh '-' '.' '%' '(' phá pattern)
local function _pesc(s) return (tostring(s or ""):gsub("(%W)", "%%%1")) end
-- Escape cho character-class [...] (trong class chỉ ^ ] % - là nguy hiểm)
local function _cesc(s) return (tostring(s or ""):gsub("([%^%]%%%-])", "%%%1")) end

-- Escape chuỗi để nhét vào JSON string. Bản cũ Send_LOCAL chỉ escape dấu " nên
-- text có \ hoặc xuống dòng làm hỏng body → server parse fail.
local function _jesc(s)
    return (tostring(s or ""):gsub('[%c"\\]', function(c)
        if c == '\\' then return '\\\\' end
        if c == '"'  then return '\\"'  end
        if c == '\n' then return '\\n'  end
        if c == '\r' then return '\\r'  end
        if c == '\t' then return '\\t'  end
        return string.format("\\u%04X", string.byte(c))
    end))
end

-- screen.size() không đổi trong 1 phiên → cache (bản cũ pcall lại mỗi lần toast).
local _scr_w, _scr_h
local function _screen_size()
    if not _scr_w then
        local ok, w, h = pcall(screen.size)
        if ok and type(w) == "number" and w > 0 then
            _scr_w = w
            _scr_h = (type(h) == "number" and h > 0) and h or 1334
        else
            _scr_w, _scr_h = 750, 1334
        end
    end
    return _scr_w, _scr_h
end

-- screen.keep(): chụp framebuffer 1 lần, mọi screen.get_color sau đó đọc từ cache
-- tới khi screen.unkeep(). Docs: xxtou.ch/docs/lua-manual/screen
local _keep_ok
local function _screen_keep()
    if _keep_ok == nil then
        _keep_ok = _isfn(screen, "keep") and _isfn(screen, "unkeep")
    end
    if _keep_ok then return (pcall(screen.keep)) end
    return false
end
local function _screen_unkeep()
    if _keep_ok then pcall(screen.unkeep) end
end

-- Docs Elite chỉ có touch.on/off/move; XXTouch cổ điển có touch.down/up.
-- Shim để m.Click chạy đúng trên CẢ HAI bản.
local _tdown, _tup
local function _touch_api()
    if _tdown == nil then
        _tdown = _isfn(touch, "down") and touch.down
            or function(id, x, y) return touch.on(id, x, y) end
        _tup = _isfn(touch, "up") and touch.up
            or function(id, x, y) return touch.off(id, x, y) end
    end
    return _tdown, _tup
end

-- string.atrim là hàm mở rộng của XXTouch; thiếu nó thì tự trim (không crash).
local function _atrim_safe(s)
    local f = rawget(string, "atrim")
    if type(f) == "function" then
        local ok, r = pcall(f, s)
        if ok and type(r) == "string" then return r end
    end
    return (tostring(s or ""):match("^%s*(.-)%s*$")) or ""
end

local _dev_name   -- cache tên máy (m.get_device_name / invalidate ở wipeFBClean)

-- ═════════════════════════════════════════════════════════════════════════
--  TOAST WEBVIEW
-- ═════════════════════════════════════════════════════════════════════════

-- Toast auto-hide dùng 1 THREAD NỀN DUY NHẤT (thay vì thread.dispatch mỗi lần show →
-- chạy lâu 24/7 sẽ tích thread). Mỗi lần show chỉ RESET _toast_ticks (deadline chung);
-- thread đếm lùi 100ms/tick, về 0 mới webview.hide(). Vì chỉ có 1 deadline chung nên
-- toast mới KHÔNG bị timer cũ nuốt.
local _toast_ticks = 0
local _toast_timer_on = false
local function _ensure_toast_timer()
    if _toast_timer_on then return end
    _toast_timer_on = true
    -- thread.dispatch(task[, error_callback]) — docs xxtou.ch/docs/lua-manual/thread.
    -- Bản cũ không có pcall/error_callback: webview.hide lỗi 1 lần là thread chết
    -- luôn mà _toast_timer_on vẫn true → từ đó toast KHÔNG BAO GIỜ tự ẩn nữa.
    local ok = pcall(thread.dispatch, function()
        while true do
            sys.msleep(100)
            if _toast_ticks > 0 then
                _toast_ticks = _toast_ticks - 1
                if _toast_ticks <= 0 then pcall(webview.hide) end
            end
        end
    end, function(err)
        _toast_timer_on = false          -- cho phép dựng lại timer ở lần show sau
        nLog("[TOAST] thread lỗi: " .. tostring(err))
    end)
    if not ok then _toast_timer_on = false end
end

-- Warm-up WebKit 1 lần: lần webview.show đầu tiên bị cold-start, text render trễ/trắng
-- → "toast đầu không hiện data". Pre-render 1 phát rồi hide để process WKWebView nóng sẵn.
local _toast_warmed = false

-- HTML tĩnh hoist ra hằng module: mỗi call chỉ nối PRE .. txt .. POST.
local _TOAST_HTML_PRE = '<html><body style="margin:0;padding:0;background:transparent;">'
    .. '<div style="width:100%;height:100%;box-sizing:border-box;'
    .. 'background:linear-gradient(135deg,#3A3A3C 0%,#1C1C1E 50%,#000000 100%);'
    .. 'display:flex;align-items:center;justify-content:center;'
    .. 'color:#FFFFFF;font-weight:700;font-size:60px;'
    .. 'font-family:-apple-system,Helvetica,Arial,sans-serif;'
    .. 'text-align:center;letter-spacing:0.5px;'
    .. 'border-radius:17px;'
    .. 'border:1px solid rgba(255,255,255,0.18);'
    .. 'box-shadow:inset 0 1px 0 rgba(255,255,255,0.15),inset 0 -2px 6px rgba(0,0,0,0.6),0 6px 16px rgba(0,0,0,0.55);'
    .. 'text-shadow:0 1px 3px rgba(0,0,0,0.8);">'
local _TOAST_HTML_POST = '</div></body></html>'

-- Text nhét thẳng vào HTML: '&' hoặc '<' đứng lẻ (vd "A & B", "1 < 2") làm VỠ layout
-- → toast trắng. Vẫn GIỮ NGUYÊN thẻ HTML hợp lệ (<br>, <b>...) và entity (&nbsp;)
-- phòng caller cũ đang dùng.
local function _toast_sanitize(s)
    s = tostring(s or "")
    if not s:find("[&<]") then return s end            -- fast path: text thuần
    s = s:gsub("&(#?%w*;?)", function(tail)
        if tail ~= "" and tail:sub(-1) == ";" then return "&" .. tail end
        return "&amp;" .. tail
    end)
    s = s:gsub("<(/?)(%a?)", function(sl, ch)
        if ch ~= "" then return "<" .. sl .. ch end     -- có vẻ là thẻ → giữ
        return "&lt;" .. sl .. ch
    end)
    return s
end

function m.showtoast_view(txt, timeout, x, y)
    -- Smart: gọi m.showtoast_view(txt, timeout, 1|2|3) → coi như y preset
    if y == nil and (x == 1 or x == 2 or x == 3) then
        y = x
        x = nil
    end
    txt = _toast_sanitize(txt)          -- FIX crash: txt = nil → nối chuỗi với nil

    local sw = _screen_size()
    local margin_x = tonumber(x) or 100
    local w = sw - 2 * margin_x
    if w < 1 then w = sw end            -- FIX: margin quá lớn → width âm, webview lỗi
    local pos_x = math.floor((sw - w) / 2)
    local h = 70
    local radius = 17
    -- y = preset tọa độ dọc, đếm từ đỉnh màn xuống (pos_y = đỉnh toast):
    --   1 = 0 (sát đỉnh) | 2 = 100 | 3 = 200 | khác = raw pixel y (BC cho caller cũ)
    local pos_y
    if y == 1 then
        pos_y = 0
    elseif y == 2 then
        pos_y = 100
    elseif y == 3 then
        pos_y = 200
    elseif y then
        pos_y = tonumber(y) or 0
    else
        pos_y = 0
    end

    -- 1 bảng cfg dùng cho cả warm-up lẫn show thật (bớt 1 lần cấp phát table)
    local cfg = {
        html = _TOAST_HTML_PRE .. txt .. _TOAST_HTML_POST,
        x = pos_x, y = pos_y, width = w, height = h,
        corner_radius = radius, ignores_hit = true,
    }

    -- Warm-up 1 lần: cold-start WKWebView làm toast đầu trắng chữ.
    if not _toast_warmed then
        _toast_warmed = true
        pcall(webview.show, cfg)
        sys.msleep(120)
    end

    pcall(webview.show, cfg)
    -- webview.show là async (loadHTMLString không block) → return ngay là caller chạy
    -- tiếp khi WebKit CHƯA paint text → nháy trắng "mất text". Settle ngắn cho paint xong.
    sys.msleep(30)

    -- Auto-hide qua timer nền chung: reset deadline = timeout giây (tick 100ms).
    _ensure_toast_timer()
    _toast_ticks = math.max(1, math.floor((tonumber(timeout) or 3) * 10))
end

-- ═════════════════════════════════════════════════════════════════════════
--  APP / WIPE
-- ═════════════════════════════════════════════════════════════════════════

-- Detect runtime: file.zip CHỈ có trên XXTouch gốc, Elite KHÔNG có.
-- Dùng rawget tránh strict-mode error.
local function _is_xxte_elite()
    local f = rawget(_G, "file")
    return not (type(f) == "table" and type(f.zip) == "function")
end

function m.close_all_app()
    if _is_xxte_elite() then
        -- XXTE Elite: app.quit("*") graceful close + clear app-switcher.
        -- Docs cảnh báo "Do not call in a locked state" → unlock nếu màn khoá.
        local ok_lk, locked = pcall(device.is_screen_locked)
        if ok_lk and locked then
            pcall(device.unlock_screen)
            sys.msleep(800)
        end
        pcall(app.quit, "*")
        sys.msleep(3000)  -- 3s grace docs Elite (app save state trước khi exit)
        return true
    end
    -- XXTouch gốc: vuốt app-switcher truyền thống (double-tap HOMEBUTTON)
    pcall(key.press, "HOMEBUTTON")
    sys.msleep(20)
    pcall(key.press, "HOMEBUTTON")
    sys.msleep(500)
    for _ = 1, 5 do
        -- pcall trọn cụm vuốt: t:move lỗi giữa chừng (bản cũ) vừa crash script
        -- vừa để lại ngón tay "dính" trên màn → mọi thao tác sau đều hỏng.
        local t
        local ok = pcall(function()
            local x, y_start, y_end, steps = 300, 1000, 0, 50
            t = touch.on(x, y_start)
            t:msleep(15)
            for s = 1, steps do
                local p = s / steps
                local ease = 1 - (1 - p) * (1 - p)
                local yy = math.floor(y_start + (y_end - y_start) * ease)
                t:move(x + math.random(-1, 1), yy)
                t:msleep(2)
            end
            t:msleep(15)
            t:off()
        end)
        if not ok and t then pcall(function() t:off() end) end
        sys.msleep(400)
    end
    return true
end

-- ─────────────────────────────────────────────────────────────────────
-- WIPE nhiều BUNDLE APP  (chuẩn API xtouch: app.bundles / app.group_info)
-- ─────────────────────────────────────────────────────────────────────

-- Dò MỌI bundle đang cài khớp 1 trong các prefix → bắt luôn app clone/mod/
-- bản mới mà không cần liệt kê tay. app.bundles() trả mảng mọi bid trên máy.
function m.find_bundles(prefixes)
    local out, seen = {}, {}
    if type(prefixes) ~= "table" then return out end
    local ok, all = pcall(app.bundles)
    if not ok or type(all) ~= "table" then return out end
    for _, bid in ipairs(all) do
        if type(bid) == "string" and not seen[bid] then
            for _, pre in ipairs(prefixes) do
                if type(pre) == "string" and bid:sub(1, #pre) == pre then
                    seen[bid] = true
                    out[#out + 1] = bid
                    break     -- khớp 1 prefix là đủ (bản cũ vẫn quét nốt các prefix còn lại)
                end
            end
        end
    end
    return out
end

-- Xoá thư mục Data + mọi group container của 1 bundle (native path, rm -rf).
function m.wipe_bundle_files(bid)
    if type(bid) ~= "string" or bid == "" then return end
    local ok, dp = pcall(app.data_path, bid)
    if ok and type(dp) == "string" and dp ~= "" then
        os.execute('rm -rf "' .. dp .. '/Library" "' .. dp .. '/Documents" "' .. dp .. '/tmp" "' .. dp .. '/SystemData"')
    end
    local ok2, gi = pcall(app.group_info, bid)
    if ok2 and type(gi) == "table" then
        for _, gp in pairs(gi) do
            if type(gp) == "string" and gp ~= "" then
                os.execute('rm -rf "' .. gp .. '/Library" "' .. gp .. '/Documents" "' .. gp .. '/tmp"')
            end
        end
    end
end

-- opts (đều optional — gọi wipeFBClean() trơn vẫn wipe full họ FB/IG như cũ):
--   opts.prefixes   : prefix tự dò app đã cài  (mặc định họ FB + Instagram)
--   opts.bundles    : list cứng luôn dọn kể cả app đã gỡ (quét rác còn sót)
--   opts.keychain   : keychain group (company domain)
--   opts.rm_prefixes: prefix rm rác trong /var/mobile/Library
--   opts.rename     : false = KHÔNG đổi tên máy (mặc định có đổi)
function m.wipeFBClean(opts)
    opts = opts or {}
    -- (math.randomseed đã chuyển lên đầu module — seed lại ở đây làm 2 lần gọi
    --  trong cùng 1 giây sinh ra tên máy TRÙNG nhau.)

    local prefixes = opts.prefixes or {
        "com.facebook.",
        "com.burbn.",       -- Instagram (bundle cũ)
        "com.instagram.",   -- Instagram (bundle mới)
    }
    local seed = opts.bundles or {
        "com.facebook.Facebook",
        "com.facebook.Messenger",
        "com.burbn.instagram",
        "com.facebook.PagesManager",
        "com.facebook.Work",
        "com.facebook.Workplace",
    }
    -- Gộp seed cứng + app dò được theo prefix, khử trùng lặp.
    local bundles, seen = {}, {}
    for _, b in ipairs(seed) do
        if not seen[b] then seen[b] = true; bundles[#bundles + 1] = b end
    end
    for _, b in ipairs(m.find_bundles(prefixes)) do
        if not seen[b] then seen[b] = true; bundles[#bundles + 1] = b end
    end

    local keychainGroups = opts.keychain or {
        "com.facebook",
        "com.burbn",
        "com.instagram",
        "T84QZS65DQ",
    }
    local rmPrefixes = opts.rm_prefixes or { "com.facebook.", "com.burbn.", "com.instagram." }

    nLog("🧾 Wipe " .. #bundles .. " bundle: " .. table.concat(bundles, ", "))

    -- ① Đóng TẤT CẢ app
    nLog("🔴 Đóng tất cả app...")
    pcall(app.quit, "*")
    sys.msleep(3000)
    nLog("🧹 Clear app data...")
    for _, b in ipairs(bundles) do
        pcall(clear.app_data, b)
        sys.msleep(500)
    end
    -- ③ Clear keychain (company domain)
    nLog("🧹 Clear keychain...")
    for _, kg in ipairs(keychainGroups) do
        pcall(clear.keychain, kg)
    end
    pcall(clear.all_keychain)
    sys.msleep(500)
    -- ④ Clear hệ thống
    nLog("🧹 Clear hệ thống...")
    pcall(clear.cookies)
    pcall(clear.caches)
    pcall(clear.safari)
    pcall(clear.pasteboard)
    pcall(clear.config)
    pcall(clear.location_caches)
    pcall(clear.all_privileges)
    for _, b in ipairs(bundles) do
        pcall(clear.push_notifications, b)
        pcall(clear.privileges, b)
    end
    sys.msleep(500)
    -- ⑤ Xóa file thủ công (data_path + group_info của TỪNG bundle)
    nLog("🧹 Xóa file thủ công...")
    for _, b in ipairs(bundles) do
        m.wipe_bundle_files(b)
    end
    os.execute('rm -rf /private/var/mobile/Library/Cookies/*')
    for _, pre in ipairs(rmPrefixes) do
        os.execute('rm -rf ' ..
            '/private/var/mobile/Library/Caches/' .. pre .. '* ' ..
            '/private/var/mobile/Library/WebKit/' .. pre .. '* ' ..
            '/private/var/mobile/Library/Preferences/' .. pre .. '* ' ..
            '/private/var/mobile/Library/SplashBoard/Snapshots/' .. pre .. '*')
    end
    sys.msleep(500)
    -- ⑥ Đóng lại TẤT CẢ app (bắt buộc trước idfav)
    pcall(app.quit, "*")
    sys.msleep(2000)
    -- ⑦ Reset IDFA + IDFV (theo docs: không truyền tham số)
    nLog("🧹 Reset IDFA/IDFV...")
    local ok_old, oldInfo = pcall(clear.idfav)
    nLog("🔑 Reset: " .. tostring(ok_old and oldInfo or "FAIL"))
    sys.msleep(1000)
    -- ⑧ Verify IDFA/V mới
    local ok_new, newInfo = pcall(clear.idfav, "read")
    nLog("🔑 New: " .. tostring(ok_new and newInfo or "FAIL"))
    -- ⑨ Clear lần 2
    nLog("🧹 Clear lần 2...")
    for _, b in ipairs(bundles) do
        pcall(clear.app_data, b)
        sys.msleep(300)
    end
    pcall(clear.all_keychain)
    pcall(clear.config)
    sys.msleep(500)
    -- ⑩ Xóa badge + push notifications
    nLog("🧹 Xóa badge...")
    for _, b in ipairs(bundles) do
        pcall(clear.push_notifications, b)
    end
    -- Respring để reset badge
    pcall(app.quit, "com.apple.springboard")
    sys.msleep(5000)

    -- ⑪ Đổi tên thiết bị (opts.rename == false → bỏ qua)
    local name
    if opts.rename ~= false then
        name = "PURY.FARM." .. tostring(math.random(1000, 9999))
        pcall(device.set_name, name)
        _dev_name = nil                 -- huỷ cache tên máy cho đúng giá trị mới
    end
    -- ⑫ Dọn bộ nhớ
    pcall(app.quit, "*")
    collectgarbage("collect")
    sys.msleep(1000)

    nLog("=" .. string.rep("=", 40))
    nLog("✅ Wipe hoàn tất! (" .. #bundles .. " bundle)")
    if name then nLog("📱 Tên: " .. name) end
    return bundles
end

function m.wipe_xxte()
    sys.toast("wipe all")
    m.close_all_app()
    sys.msleep(2000)
    for _, b in ipairs({ "com.facebook.Facebook", "com.facebook.Messenger" }) do
        pcall(clear.app_data, b)
        pcall(clear.keychain, b)
    end
    pcall(clear.all_keychain)
    sys.msleep(4000)
end

function m.random_contacts(num)
    num = tonumber(num) or 20
    pcall(utils.remove_all_contacts)
    local first = { "Anh", "Binh", "Cuong", "Dung", "Hieu", "Khanh", "Long", "Minh", "Nam", "Phong" }
    local last  = { "Nguyen", "Tran", "Le", "Pham", "Hoang", "Vu", "Dang", "Bui", "Do", "Phan" }

    local contacts = {}
    for _ = 1, num do
        local fname = first[math.random(#first)]
        local lname = last[math.random(#last)]
        local phone = "09" .. math.random(10000000, 99999999)
        local gmail = string.lower(fname .. lname .. math.random(100, 999)) .. "@gmail.com"
        contacts[#contacts + 1] = {
            firstName    = fname,
            lastName     = lname,
            phoneNumbers = { phone },
            emails       = { gmail },
        }
    end
    local ok = pcall(utils.add_contacts, contacts)
    if not ok then nLog("random_contacts: utils.add_contacts FAIL") end
end

-- ═════════════════════════════════════════════════════════════════════════
--  OCR / MÀU CƠ BẢN
-- ═════════════════════════════════════════════════════════════════════════

function m.OCR_FindAndClick(textCanTim, x1, y1, x2, y2)
    -- hoist: bản cũ gọi string.lower(textCanTim) LẠI trong mỗi vòng lặp
    local need = string.lower(tostring(textCanTim or ""))
    if need == "" then return false end
    if not x1 then
        x1, y1 = 0, 0
        x2, y2 = _screen_size()
    end
    -- Validate coordinates
    if x1 > x2 then x1, x2 = x2, x1 end
    if y1 > y2 then y1, y2 = y2, y1 end

    local ok, ocr = pcall(screen.ocr_text, x1, y1, x2, y2)
    if not ok or type(ocr) ~= "table" then
        return false
    end
    -- Loop through all OCR results to find matching text
    for i = 1, #ocr do
        local it = ocr[i]
        if type(it) == "table" and (it.text or it.recognized_text) then
            local txt = _atrim_safe(it.text or it.recognized_text)
            if string.find(string.lower(txt), need, 1, true) then
                -- Use actual position from OCR result
                local cx = it.x or (it.left and it.right and (it.left + it.right) / 2) or (x1 + x2) / 2
                local cy = it.y or (it.top and it.bottom and (it.top + it.bottom) / 2) or (y1 + y2) / 2
                if type(it.center) == "table" then
                    cx = it.center.x or it.center[1] or cx
                    cy = it.center.y or it.center[2] or cy
                end
                print("✅ Found: " .. txt)
                print("   Tap at: (" .. cx .. ", " .. cy .. ")")
                touch.tap(cx, cy)
                return true
            end
        else
            -- Fallback nếu ocr[i] chỉ là string (dạng text_list của screen.ocr_text)
            local txt = _atrim_safe(tostring(it or ""))
            if string.find(string.lower(txt), need, 1, true) then
                local cx = (x1 + x2) / 2
                local cy = (y1 + y2) / 2
                print("✅ Found: " .. txt)
                print("   Tap at: (" .. cx .. ", " .. cy .. ")")
                touch.tap(cx, cy)
                return true
            end
        end
    end
    return false
end

function m.waitcolorText(...)
    local tab = { ... }
    local total = select('#', ...)
    -- Kiểm tra tham số cuối có phải là 0/1 (cờ show_toast) hay không
    local show_toast = 1
    local last_param = tab[total]
    if type(last_param) == "number" and (last_param == 0 or last_param == 1) then
        show_toast = last_param
        total = total - 1
    end
    -- 3 tham số cuối: cont, value, text  (value hiện KHÔNG dùng, giữ chỗ cho BC)
    local cont = tonumber(tab[total - 2]) or 1
    local text = tostring(tab[total] or "")
    local j = 1
    while j <= cont do
        local i = 1
        while i <= total - 3 do
            local x = tab[i]
            local y = tab[i + 1]
            local color = tab[i + 2]
            if show_toast ~= 0 then
                sys.toast(text .. ".." .. j)
            end
            local ok, c = pcall(screen.get_color, x, y)
            if ok and c == color then
                sys.msleep(1000)
                return x, y
            end
            i = i + 3
        end
        j = j + 1
        if j <= cont then
            sys.msleep(1000)
        end
    end
    return 0
end

function m.checkColor(x, y, color, mode)
    local ok, c = pcall(screen.get_color, x, y)
    if not ok then return false end
    if mode == 1 then
        return c == color
    elseif mode == 2 then
        return c ~= color
    else
        sys.alert("Sai mode! Chỉ dùng 1 hoặc 2")
        return false
    end
end

function m.controlVPN(mode)
    local ok_st, is_on = pcall(device.is_vpn_on)
    if not ok_st then is_on = false end

    if mode == 1 then
        -- Bật VPN
        if is_on then
            sys.toast("VPN đã bật")
            return true
        end
        pcall(device.turn_on_vpn)
        sys.msleep(1500)  -- chờ VPN lên
        local ok2, st = pcall(device.is_vpn_on)
        local res = ok2 and st == true
        sys.toast("VPN ON: " .. tostring(res))
        return res
    elseif mode == 2 then
        -- Tắt VPN
        if not is_on then
            sys.toast("VPN đã tắt")
            return true
        end
        pcall(device.turn_off_vpn)
        sys.msleep(1500)
        local ok2, st = pcall(device.is_vpn_on)
        local res = ok2 and st == false
        sys.toast("VPN OFF: " .. tostring(res))
        return res
    else
        sys.alert("Sai mode! Chỉ dùng 1 hoặc 2")
        return false
    end
end

-- ═════════════════════════════════════════════════════════════════════════
--  XOAINFO (Backup / Reset / Restore)
-- ═════════════════════════════════════════════════════════════════════════

local _XOAINFO_BID = "com.ienthach.XoaInfo"

function m.Backup_RRS(name, ghichu)
    name = name or ""
    ghichu = ghichu or ""
    sys.toast("Reset Backup_RRS")

    -- url-encode de an toan voi khoang trang / ky tu dac biet
    local function urlencode(s)
        s = tostring(s or "")
        return (s:gsub("[^%w%-_%.~]", function(c)
            return string.format("%%%02X", string.byte(c))
        end))
    end
    -- Mo app qua URL scheme, gan name + ghichu thang vao query
    -- VD: XoaInfo://Reset?RRS&name=abcxey&ghichu=sdfsdkfjals
    local url = "XoaInfo://Reset?RRS&name=" .. urlencode(name) .. "&ghichu=" .. urlencode(ghichu)
    pcall(app.open_url, url)
    sys.msleep(4000)
    local i = 1
    repeat
        sys.toast("Chờ BackUP DONE : " .. i)
        local ok, running = pcall(app.is_running, _XOAINFO_BID)
        if ok and not running then
            sys.toast('BackUP OK')
            sys.msleep(4000)
            return false
        end
        i = i + 1
        sys.msleep(1000)
    until i >= 60
end

function m.ResetData()
    sys.toast("Reset Data")
    pcall(app.run, _XOAINFO_BID)
    sys.msleep(2000)
    m.waitcolorText(693, 70, 0x007aff, 31, 1, "open Xoainfo")
    pcall(app.open_url, "XoaInfo://Reset")
    sys.msleep(4000)
    local i = 1
    repeat
        sys.toast("Chờ Reset Data DONE : " .. i)
        local ok, running = pcall(app.is_running, _XOAINFO_BID)
        if ok and not running then
            sys.toast('Reset Data OK')
            sys.msleep(4000)
            return false
        end
        i = i + 1
        sys.msleep(1000)
    until i >= 60
    sys.msleep(4000)
end

-- m.Restore và m.Restore_log_khach vốn giống hệt nhau, chỉ khác số vòng chờ và
-- cách xử lý khi hết RRS → gộp lại 1 impl, hành vi từng hàm giữ NGUYÊN.
local function _xoainfo_restore(Name_File_Xoainfo, maxLoop, on_no_rrs)
    sys.toast("Restore Data")
    pcall(app.run, _XOAINFO_BID)
    sys.msleep(2000)
    m.waitcolorText(693, 70, 0x007aff, 31, 1, "open Xoainfo")
    if Name_File_Xoainfo ~= nil then
        pcall(app.open_url, "XoaInfo://Restore?" .. tostring(Name_File_Xoainfo))
    else
        pcall(app.open_url, "XoaInfo://Restore")
    end
    sys.msleep(4000)
    local i = 1
    repeat
        sys.toast("Chờ Restore Data DONE : " .. i)
        local ok, running = pcall(app.is_running, _XOAINFO_BID)
        if ok and not running then
            sys.toast('Restore Data OK')
            sys.msleep(4000)
            return false
        end
        if m.colorgiong({ 388, 769, 0x007aff }) then
            return on_no_rrs()
        end
        i = i + 1
        sys.msleep(1000)
    until i >= maxLoop
    if m.Check_findTextAndClick("License", 289, 676, 461, 748) then
        -- đóng ứng dụng restore lại
        pcall(app.close, _XOAINFO_BID)
        sys.msleep(2000)
    end
    sys.msleep(4000)
end

function m.Restore(Name_File_Xoainfo)
    return _xoainfo_restore(Name_File_Xoainfo, 60, function()
        sys.alert('Hết RRS')
        os.exit()
    end)
end

function m.Restore_log_khach(Name_File_Xoainfo)
    return _xoainfo_restore(Name_File_Xoainfo, 40, function()
        return "KhongCo_RRS"
    end)
end

-- ═════════════════════════════════════════════════════════════════════════
--  FILE / PLIST / DEVICE
-- ═════════════════════════════════════════════════════════════════════════

function m.readPlistKey(path, key)
    path = tostring(path or "")
    key  = tostring(key or "")
    if path == "" or key == "" then return "nil" end
    -- Bản cũ: io.popen("cat "..path) → fork hẳn 1 shell + tiến trình cat cho MỖI
    -- lần đọc (chậm), và path có khoảng trắng là hỏng vì không quote.
    -- io.open cho kết quả y hệt, nhanh hơn nhiều bậc, không rủi ro shell.
    local ok_open, f = pcall(io.open, path, "r")
    if not ok_open or not f then
        nLog("readPlistKey FAIL open: " .. path)
        return "nil"
    end
    local ok, xml = pcall(function() return f:read("*a") end)
    pcall(function() f:close() end)
    if not ok or type(xml) ~= "string" then return "nil" end

    -- FIX: key nội suy thẳng vào pattern → key chứa '-' '.' '%' '(' match SAI/hụt.
    local k = _pesc(key)
    -- string
    local value = xml:match("<key>" .. k .. "</key>%s*<string>(.-)</string>")
    if value then return value end
    -- integer
    value = xml:match("<key>" .. k .. "</key>%s*<integer>(.-)</integer>")
    if value then return value end
    -- boolean
    if xml:match("<key>" .. k .. "</key>%s*<true%s*/>") then return "true" end
    if xml:match("<key>" .. k .. "</key>%s*<false%s*/>") then return "false" end

    return "nil"
end

-- Cache tên máy: bản cũ gọi 2 pcall + 2 closure cho MỖI lần Send_LOCAL/Send_ServerLog.
-- Truyền force = true để đọc lại (m.wipeFBClean tự huỷ cache khi đổi tên).
function m.get_device_name(force)
    if not force and type(_dev_name) == "string" and _dev_name ~= "" then
        return _dev_name
    end
    -- xxtouch: device.name()  |  XXTE elite: device.get_name()
    local ok, name = pcall(function() return device.name() end)
    if ok and type(name) == "string" and name ~= "" then
        _dev_name = name
        return _dev_name
    end
    ok, name = pcall(function() return device.get_name() end)
    if ok and type(name) == "string" and name ~= "" then
        _dev_name = name
        return _dev_name
    end
    return ""
end

-- ═════════════════════════════════════════════════════════════════════════
--  HTTP
-- ═════════════════════════════════════════════════════════════════════════
-- Bản cũ: require trong thân hàm + KHÔNG timeout + KHÔNG pcall
--   → server tắt / rớt Wi-Fi = http.request TREO theo timeout TCP mặc định
--     (có thể ~75s) chặn đứng automation; lỗi socket thì crash cả script.
-- Giờ ưu tiên module http NATIVE của XXTouch (docs xxtou.ch/docs/lua-manual/http:
--   code, header_json, body = http.post(url[, timeout_giây, headers, body]) )
-- vì nó có timeout sẵn và không phụ thuộc luasocket; thiếu thì mới fallback
-- socket.http + ltn12 như cũ.

m.HTTP_TIMEOUT = 5          -- giây

local _http_native, _sock_http, _ltn12, _json_mod
local function _http_native_get()
    if _http_native == nil then
        local g = rawget(_G, "http")
        _http_native = (_isfn(g, "post") and g) or false
    end
    return _http_native
end
local function _socket_get()
    if _sock_http == nil then
        local ok1, h = pcall(require, "socket.http")
        local ok2, l = pcall(require, "ltn12")
        _sock_http = (ok1 and type(h) == "table") and h or false
        _ltn12     = (ok2 and type(l) == "table") and l or false
    end
    if _sock_http then _sock_http.TIMEOUT = m.HTTP_TIMEOUT end
    return _sock_http, _ltn12
end
local function _json_get()
    if _json_mod == nil then
        local ok, j = pcall(require, "json")
        if not (ok and type(j) == "table") then
            local g = rawget(_G, "json")
            j = (type(g) == "table") and g or nil
        end
        _json_mod = j or false
    end
    return _json_mod
end

-- POST dùng chung cho các hàm gửi log/IP/dịch. Trả: code (number|nil), body (string)
local function _http_post(url, ctype, body, extra_headers)
    local headers = { ["Content-Type"] = ctype }
    if extra_headers then
        for k, v in pairs(extra_headers) do headers[k] = v end
    end

    local hn = _http_native_get()
    if hn then
        -- http.post(url[, timeout_giây, headers, body]) → code, header_json, body
        local ok, code, _, res = pcall(hn.post, url, m.HTTP_TIMEOUT, headers, body)
        if ok then return code, tostring(res or "") end
        return nil, tostring(code or "")
    end

    local http, ltn12 = _socket_get()
    if not http or not ltn12 then
        nLog("[HTTP] không có module http/luasocket")
        return nil, ""
    end
    headers["Content-Length"] = tostring(#body)
    local resp = {}
    local ok, r1, code = pcall(http.request, {
        url     = url,
        method  = "POST",
        headers = headers,
        source  = ltn12.source.string(body),
        sink    = ltn12.sink.table(resp),
    })
    if not ok then return nil, tostring(r1 or "") end
    return code, table.concat(resp)
end

local URL_DATA       = "http://192.168.4.251:3001/data"
local URL_SERVER_LOG = "http://192.168.4.251:3001/api/server-log"
local URL_IP_BANNER  = "http://192.168.4.251:3001/api/ip-banner/add"

function m.Send_LOCAL(text)
    -- FIX escape: bản cũ CHỈ escape dấu " → text có \ hoặc xuống dòng làm hỏng
    -- JSON, server parse fail. Giờ escape đầy đủ giống Send_ServerLog.
    local body = '{"text":"' .. _jesc(text) .. '","device":"' .. _jesc(m.get_device_name()) .. '"}'
    local code, res_text = _http_post(URL_DATA, "application/json", body)
    nLog(string.format("📤 %s | 📡 %s | 📩 %s", tostring(text), tostring(code), res_text))
end

-- KHAC m.Send_LOCAL (do la /data {text,device}). Day la func RIENG gui log
-- len /api/server-log voi JSON {device, content}. Server tu them time/ip va
-- tu suy 'status' tu content (khong khop -> "OTHER").
function m.Send_ServerLog(content)
    local body = '{"device":"' .. _jesc(m.get_device_name()) .. '","content":"' .. _jesc(content) .. '"}'
    local code, res_text = _http_post(URL_SERVER_LOG, "application/json", body)
    nLog(string.format("📡 ServerLog | code=%s | %s", tostring(code), res_text))
end

-- Gui IP len /api/ip-banner/add. Schema server (DA VERIFY THUC TE):
-- body = TEXT THO, 1 IP moi dong (KHONG phai JSON). 'ip' co the 1 IP hoac
-- nhieu IP cach nhau "\n".
function m.Send_IP_Baner(ip)
    local body = tostring(ip or ""):gsub("^%s+", ""):gsub("%s+$", "")
    local code, res_text = _http_post(URL_IP_BANNER, "text/plain", body)
    nLog(string.format("📡 IP_Baner | code=%s | %s", tostring(code), res_text))
end

-- Gui text den API dich -> tra ve ban dich Tieng Viet.
-- Tra ve: (translated_text, source_language) neu OK.
--         Neu loi mang/parse -> tra ve (text goc, nil) de caller van chay tiep.
local TRANSLATE_URL     = "http://192.168.4.251:3002/api/translate"
local TRANSLATE_API_KEY = "0d2d5117798d9d15a32937d4fb70a77e24cbaff35b3be26bc9c9ef018090893c"
function m.translate_text(text)
    text = tostring(text or "")
    if text == "" then return "", nil end
    local json = _json_get()
    if not json or type(json.encode) ~= "function" then
        nLog("🌐 dich LOI: thiếu module json")
        return text, nil
    end
    local okE, body = pcall(json.encode, { text = text })
    if not okE or type(body) ~= "string" then
        nLog("🌐 dich LOI: json.encode fail")
        return text, nil
    end
    local code, raw = _http_post(TRANSLATE_URL, "application/json", body,
        { ["x-api-key"] = TRANSLATE_API_KEY })
    raw = tostring(raw or "")
    local ok, d = pcall(json.decode, raw)
    if ok and type(d) == "table" and d.success and d.translated_text then
        nLog(string.format("🌐 dich [%s] %s -> %s",
            tostring(d.source_language), text, d.translated_text))
        return d.translated_text, d.source_language
    end
    nLog(string.format("🌐 dich LOI | code=%s | %s", tostring(code), raw))
    return text, nil   -- fallback: giu nguyen text goc
end

-- ═════════════════════════════════════════════════════════════════════════
--  THAO TÁC MÀN HÌNH / FILE
-- ═════════════════════════════════════════════════════════════════════════

function m.keoxuong_random(scroll_count)
    -- Nếu scroll_count = nil hoặc 0, mới random
    if not scroll_count or scroll_count == 0 then
        scroll_count = (math.random(0, 1) == 0) and 5 or 15
    end
    scroll_count = tonumber(scroll_count) or 0
    local min_delay = 2000
    local max_delay = 8000
    sys.log("[SCROLL] " .. scroll_count .. " scroll(s)")
    for _ = 1, scroll_count do
        local delay = math.random(min_delay, max_delay)
        local x = 540
        local y_start = 600
        local y_end = 200
        -- FIX API: touch.move(finger_id, x, y) cần finger_id, và touch.off(finger_id).
        -- Bản cũ gọi touch.move(x, y_end) / touch.off() → thiếu tham số (sai docs).
        -- Dạng object touch.on():move():off() là dạng chuẩn ở xxtou.ch.
        local t
        local ok = pcall(function()
            t = touch.on(x, y_start)
            t:msleep(100)
            t:move(x, y_end)
            t:msleep(100)
            t:off()
        end)
        if not ok and t then pcall(function() t:off() end) end
        sys.msleep(delay)
    end
end

local _SCRIPT_DIR = "/var/mobile/Media/1ferver/lua/scripts/"

-- GhiFile / GhiFile_XongXoa chỉ khác mode "a" / "w" → gộp 1 impl.
-- Guard nil-crash + fd-leak: io.open có thể trả nil (FS hiccup/sandbox). Trước đây
-- file:write sẽ "index nil" → crash NGUYÊN script đang chạy nhiều giờ.
local function _write_file(text, namefile, mode)
    local nf = tostring(namefile or "")
    if nf == "" then
        sys.log("GhiFile FAIL: thiếu tên file")
        return
    end
    local path = _SCRIPT_DIR .. nf
    local ok, file = pcall(io.open, path, mode)
    if not ok or not file then
        sys.log("GhiFile FAIL open: " .. path)
        return
    end
    local okw = pcall(function() file:write(tostring(text or ""), "\n") end)
    pcall(function() file:close() end)
    if not okw then sys.log("GhiFile FAIL write: " .. path) end
end

function m.GhiFile(text, namefile)
    _write_file(text, namefile, "a")
end

function m.GhiFile_XongXoa(text, namefile)
    _write_file(text, namefile, "w")
end

function m.DocFile(namefile)
    local nf = tostring(namefile or "")
    if nf == "" then return nil end
    local path = _SCRIPT_DIR .. nf
    local ok_open, file = pcall(io.open, path, "r")
    if not ok_open or not file then
        sys.log("File not found: " .. path)
        return nil
    end
    local ok, content = pcall(function() return file:read("*a") end)
    pcall(function() file:close() end)
    if not ok then return nil end
    return content
end

function m.splitString(data, delimiter)
    local parts = {}
    data = tostring(data or "")
    -- FIX: delimiter nội suy thẳng vào [class] → ký tự ^ ] % - làm VỠ pattern
    -- (nil delimiter thì bản cũ crash "malformed pattern").
    local d = _cesc(delimiter == nil and "," or delimiter)
    if d == "" then return parts end
    for match in string.gmatch(data, "([^" .. d .. "]+)") do
        parts[#parts + 1] = match
    end
    return parts
end

function m.trim(str)
    return string.match(tostring(str or ""), "^%s*(.-)%s*$") or ""
end

-- ── ẢNH ──────────────────────────────────────────────────────────────────
-- Bản cũ image.load_file MỖI lần gọi (đọc disk + decode lại) và KHÔNG BAO GIỜ
-- gọi img:destroy() → vừa chậm vừa phình RAM khi chạy 24/7.
-- Docs Elite: "khi không dùng nữa nhớ gọi image:destroy để giải phóng".
-- Ảnh template rất nhỏ và dùng đi dùng lại → cache 1 lần, giữ nguyên vòng đời
-- script; cần dọn tay thì gọi m.free_images().
local _IMG_DIR = "/var/mobile/Media/1ferver/lua/scripts/IMG/"
local _imgCache = {}

local function _img_get(name)
    local k = tostring(name or "")
    if k == "" then return nil end
    local c = _imgCache[k]
    if c then return c.img, c.w, c.h end
    local ok, img = pcall(image.load_file, _IMG_DIR .. k)
    if not ok or not img then return nil end
    local okz, w, h = pcall(function() return img:size() end)
    if not okz or type(w) ~= "number" then w, h = 0, 0 end
    _imgCache[k] = { img = img, w = w, h = h or 0 }
    return img, w, h or 0
end

-- Giải phóng toàn bộ ảnh template đang cache (img:destroy theo docs).
function m.free_images()
    for k, c in pairs(_imgCache) do
        if c and c.img then pcall(function() c.img:destroy() end) end
        _imgCache[k] = nil
    end
    collectgarbage("collect")
end

function m.findClick_IMG(image_name, x1, y1, x2, y2, confidence)
    confidence = tonumber(confidence) or 85
    local img = _img_get(image_name)
    if not img then
        return false
    end
    -- screen.find_image(sub_image[, similarity, left, top, right, bottom])
    local ok, x, y = pcall(screen.find_image, img, confidence, x1, y1, x2, y2)
    if ok and x and x ~= -1 and y and y ~= -1 then
        sys.log("✅ " .. tostring(image_name) .. " (" .. x .. ", " .. y .. ")")
        touch.tap(x, y)
        sys.msleep(200)
        return true
    end
    return false
end

function m.Click_IMG_Center(name, x1, y1, x2, y2, conf)
    conf = tonumber(conf) or 95   -- screen.find_image mặc định 95, thang 1~100
    local small, w, h = _img_get(name)
    if not small then
        sys.log("❌ IMG load fail: " .. _IMG_DIR .. tostring(name))
        return false
    end
    -- screen.find_image trả góc trên-trái -> cộng nửa kích thước ảnh = tâm
    local ok, fx, fy = pcall(screen.find_image, small, conf, x1, y1, x2, y2)
    if ok and fx and fy and fx ~= -1 and fy ~= -1 then
        local cx, cy = math.floor(fx + w / 2), math.floor(fy + h / 2)
        sys.log(string.format("✅ %s topleft(%d,%d) %dx%d -> tap tâm(%d,%d)", tostring(name), fx, fy, w, h, cx, cy))
        touch.tap(cx, cy)
        sys.msleep(300)
        return true
    end
    sys.log(string.format("❌ %s NOT FOUND (conf=%d vùng %s,%s,%s,%s)",
        tostring(name), conf, tostring(x1), tostring(y1), tostring(x2), tostring(y2)))
    return false
end

function m.ip_local()
    local ip = "Wi-Fi is off"
    local ok, list = pcall(device.ifaddrs)
    if ok and type(list) == "table" then
        -- KHÔNG break: giữ đúng hành vi cũ là lấy bản ghi en0 CUỐI CÙNG
        -- (máy có cả IPv4 lẫn IPv6 trên en0).
        for _, v in ipairs(list) do
            if type(v) == "table" and v[1] == "en0" then
                ip = v[2] or ip
            end
        end
    end
    sys.log(ip)
    return ip
end

function m.findColorTap(colors, similarity, x1, y1, x2, y2)
    similarity = tonumber(similarity) or 96
    if type(colors) ~= "table" then return false end
    if colors[1] and type(colors[1]) ~= "table" then
        colors = { colors }
    end
    -- screen.find_color({points}[, similarity, left, top, right, bottom])
    local ok, x, y = pcall(screen.find_color, colors, similarity, x1, y1, x2, y2)
    if ok and x and y and x > 0 and y > 0 then
        touch.tap(x, y)
        sys.msleep(150)
        return true
    end
    return false
end

-- ══════════════ FIND TEXT UNIFIED (XXTouch + XXTouch Elite) ══════════════

m.FT_LOG         = true    -- false = tắt log [FT] cho chạy production (đỡ I/O)
m.FT_OCR_LEVEL   = 0       -- 0 = accurate (chính xác hơn), 1 = fast
m.FT_OCR_TIMEOUT = 3000    -- ms, theo mặc định docs
m.FT_USE_WORDS   = false   -- true = truyền keyword vào 'words' (candidate words)
                           --        của Vision để tăng nhận dạng từ lạ
m.FT_DEEP_SCAN   = false   -- true = khi pass ĐA NGÔN NGỮ đọc ra chữ mà không khớp,
                           --        vẫn quét thêm lần lượt TỪNG ngôn ngữ (chậm ~15x).
                           --        Chỉ bật nếu gặp app mà Vision đọc kém ở chế độ
                           --        nhiều ngôn ngữ và cần ép riêng 1 thứ tiếng.

-- Cache vị trí trúng gần nhất để ưu tiên quét lại vùng cũ trước
local _ftCache, _ftCacheN = {}, 0

-- ── Bỏ dấu tiếng Việt + lower-case ──────────────────────────────────────
-- Bản cũ dựng LẠI bảng ~70 phần tử rồi chạy 67 lượt gsub cho MỖI lần gọi, mà
-- hàm này là hot-path (gọi cho từng item OCR, lồng trong vòng cụm). Giờ bảng là
-- hằng module + quét 1 LƯỢT duy nhất (pattern bắt trọn 1 ký tự UTF-8, tra bảng;
-- không có trong bảng thì gsub giữ nguyên).
-- Bổ sung CHỮ HOA có dấu: string.lower của Lua chỉ hạ ASCII nên "ĐĂNG NHẬP"
-- trước đây KHÔNG được bỏ dấu → tìm text viết hoa hay trượt.
local _FT_TONE_MAP = {
    ["à"]="a",["á"]="a",["ạ"]="a",["ả"]="a",["ã"]="a",
    ["â"]="a",["ầ"]="a",["ấ"]="a",["ậ"]="a",["ẩ"]="a",["ẫ"]="a",
    ["ă"]="a",["ằ"]="a",["ắ"]="a",["ặ"]="a",["ẳ"]="a",["ẵ"]="a",
    ["è"]="e",["é"]="e",["ẹ"]="e",["ẻ"]="e",["ẽ"]="e",
    ["ê"]="e",["ề"]="e",["ế"]="e",["ệ"]="e",["ể"]="e",["ễ"]="e",
    ["ì"]="i",["í"]="i",["ị"]="i",["ỉ"]="i",["ĩ"]="i",
    ["ò"]="o",["ó"]="o",["ọ"]="o",["ỏ"]="o",["õ"]="o",
    ["ô"]="o",["ồ"]="o",["ố"]="o",["ộ"]="o",["ổ"]="o",["ỗ"]="o",
    ["ơ"]="o",["ờ"]="o",["ớ"]="o",["ợ"]="o",["ở"]="o",["ỡ"]="o",
    ["ù"]="u",["ú"]="u",["ụ"]="u",["ủ"]="u",["ũ"]="u",
    ["ư"]="u",["ừ"]="u",["ứ"]="u",["ự"]="u",["ử"]="u",["ữ"]="u",
    ["ỳ"]="y",["ý"]="y",["ỵ"]="y",["ỷ"]="y",["ỹ"]="y",
    ["đ"]="d",
    -- chữ HOA có dấu (bản cũ thiếu hoàn toàn)
    ["À"]="a",["Á"]="a",["Ạ"]="a",["Ả"]="a",["Ã"]="a",
    ["Â"]="a",["Ầ"]="a",["Ấ"]="a",["Ậ"]="a",["Ẩ"]="a",["Ẫ"]="a",
    ["Ă"]="a",["Ằ"]="a",["Ắ"]="a",["Ặ"]="a",["Ẳ"]="a",["Ẵ"]="a",
    ["È"]="e",["É"]="e",["Ẹ"]="e",["Ẻ"]="e",["Ẽ"]="e",
    ["Ê"]="e",["Ề"]="e",["Ế"]="e",["Ệ"]="e",["Ể"]="e",["Ễ"]="e",
    ["Ì"]="i",["Í"]="i",["Ị"]="i",["Ỉ"]="i",["Ĩ"]="i",
    ["Ò"]="o",["Ó"]="o",["Ọ"]="o",["Ỏ"]="o",["Õ"]="o",
    ["Ô"]="o",["Ồ"]="o",["Ố"]="o",["Ộ"]="o",["Ổ"]="o",["Ỗ"]="o",
    ["Ơ"]="o",["Ờ"]="o",["Ớ"]="o",["Ợ"]="o",["Ở"]="o",["Ỡ"]="o",
    ["Ù"]="u",["Ú"]="u",["Ụ"]="u",["Ủ"]="u",["Ũ"]="u",
    ["Ư"]="u",["Ừ"]="u",["Ứ"]="u",["Ự"]="u",["Ử"]="u",["Ữ"]="u",
    ["Ỳ"]="y",["Ý"]="y",["Ỵ"]="y",["Ỷ"]="y",["Ỹ"]="y",
    ["Đ"]="d",

    -- OCR (Apple Vision) rất hay đọc dấu tiếng Việt THÀNH DẤU LATIN KHÁC:
    --   "tài" -> "täi" | "khoản" -> "khoån" | "mật" -> "mât"
    -- Mấy ký tự này không có trong bảng trên nên gsub giữ nguyên → so sánh trượt
    -- dù OCR đọc gần đúng. Gom hết về chữ gốc ASCII.
    ["ä"]="a",["å"]="a",["ā"]="a",["ą"]="a",["ǎ"]="a",["æ"]="a",["ª"]="a",
    ["ë"]="e",["ē"]="e",["ĕ"]="e",["ė"]="e",["ę"]="e",["ě"]="e",
    ["ï"]="i",["î"]="i",["ī"]="i",["ĭ"]="i",["į"]="i",["ı"]="i",
    ["ö"]="o",["ø"]="o",["ō"]="o",["ŏ"]="o",["ő"]="o",["œ"]="o",["º"]="o",
    ["ü"]="u",["û"]="u",["ū"]="u",["ŭ"]="u",["ů"]="u",["ű"]="u",["ų"]="u",
    ["ÿ"]="y",["ŷ"]="y",
    ["ñ"]="n",["ń"]="n",["ň"]="n",
    ["ç"]="c",["ć"]="c",["č"]="c",
    ["š"]="s",["ś"]="s",["ş"]="s",
    ["ž"]="z",["ź"]="z",["ż"]="z",
    ["ğ"]="g",["ĝ"]="g",["ł"]="l",["ð"]="d",["þ"]="p",
    ["ţ"]="t",["ť"]="t",["ř"]="r",
    -- HOA: string.lower cua Lua chi ha ASCII nen phai liet ke rieng
    ["Ä"]="a",["Å"]="a",["Ā"]="a",["Ą"]="a",["Æ"]="a",
    ["Ë"]="e",["Ē"]="e",["Ė"]="e",["Ę"]="e",["Ě"]="e",
    ["Ï"]="i",["Î"]="i",["Ī"]="i",["Į"]="i",
    ["Ö"]="o",["Ø"]="o",["Ō"]="o",["Ő"]="o",["Œ"]="o",
    ["Ü"]="u",["Û"]="u",["Ū"]="u",["Ů"]="u",["Ű"]="u",
    ["Ÿ"]="y",["Ñ"]="n",["Ç"]="c",["Č"]="c",["Š"]="s",["Ž"]="z",["Ł"]="l",
}

local function _ft_removeTone(s)
    s = tostring(s or ""):lower()
    -- Vision co luc tra dang NFD: chu goc + DAU ROI (U+0300..U+036F) thay vi 1 ky tu
    -- ghep san. Bang tra o tren chi co dang ghep san, nen "a"+U+0300 truot het.
    -- Boc dau roi ra truoc. 0xCC/0xCD la byte DAN cua 2 khoang do; ca hai deu > 0xBF
    -- nen khong bao gio la byte tiep noi cua ky tu khac -> khong cham vao chu Nhat/CJK.
    s = s:gsub("\204[\128-\191]", ""):gsub("\205[\128-\175]", "")
    -- "[\128-\255][\128-\191]*" = 1 ký tự UTF-8 trọn vẹn (byte dẫn + byte tiếp nối)
    return (s:gsub("[\128-\255][\128-\191]*", _FT_TONE_MAP))
end

-- Cache chuỗi đã normalize: cùng 1 keyword/1 item bị normalize lại rất nhiều lần
-- trong vòng chờ và vòng gom cụm.
local _normCache, _normN = {}, 0
local function _ft_normalize(t)
    if type(t) == "table" then
        local okc, joined = pcall(table.concat, t, " ")   -- bản cũ crash nếu mảng có phần tử không phải string
        t = okc and joined or ""
    end
    if type(t) ~= "string" then t = tostring(t or "") end
    local hit = _normCache[t]
    if hit then return hit end
    local s = _ft_removeTone(t)
    -- GIU byte non-ASCII (\128-\255) de KHONG nuot chu Nhat/CJK.
    s = s:gsub("[^%w%s\128-\255]", " "):gsub("%s+", " ")
    s = s:match("^%s*(.-)%s*$") or ""
    if _normN > 400 then _normCache, _normN = {}, 0 end
    _normCache[t] = s
    _normN = _normN + 1
    return s
end

-- Bỏ khoảng trắng — cũng cache vì _ft_isMatch gọi lại với cùng needle rất nhiều lần
local _nspCache, _nspN = {}, 0
local function _ft_nospace(s)
    local hit = _nspCache[s]
    if hit then return hit end
    local v = s:gsub("%s+", "")
    if _nspN > 400 then _nspCache, _nspN = {}, 0 end
    _nspCache[s] = v
    _nspN = _nspN + 1
    return v
end

-- Levenshtein distance (chỉ dùng khi options.fuzzy=true)
local function _ft_levenshtein(a, b)
    local la, lb = #a, #b
    if la == 0 then return lb end
    if lb == 0 then return la end
    local prev, cur = {}, {}
    for j = 0, lb do prev[j] = j end
    for i = 1, la do
        cur[0] = i
        local ai = a:byte(i)
        for j = 1, lb do
            local cost = (ai == b:byte(j)) and 0 or 1
            local v = prev[j] + 1
            local v2 = cur[j - 1] + 1
            if v2 < v then v = v2 end
            local v3 = prev[j - 1] + cost
            if v3 < v then v = v3 end
            cur[j] = v
        end
        prev, cur = cur, prev     -- hoán đổi buffer thay vì copy nguyên hàng
    end
    return prev[lb]
end

-- Match: substring trước; fuzzy chỉ khi opts.fuzzy=true
local function _ft_isMatch(haystack, needle, opts)
    if needle == "" or haystack == "" then return false end
    if haystack:find(needle, 1, true) then return true end
    local h2 = _ft_nospace(haystack)
    local n2 = _ft_nospace(needle)
    if n2 ~= "" and h2:find(n2, 1, true) then return true end
    if not opts or not opts.fuzzy then return false end
    local thr = opts.threshold or 0.9
    local nl = #needle
    for i = 1, math.max(1, #haystack - nl + 1) do
        local seg = haystack:sub(i, i + nl - 1)
        local sim = 1 - _ft_levenshtein(seg, needle) / nl
        if sim >= thr then return true end
    end
    return false
end

-- Đếm số KÝ TỰ UTF-8 (đếm byte không phải byte tiếp nối)
local function _u8count(s)
    local _, n = s:gsub("[^\128-\191]", "")
    return n
end

-- Extract x,y,w,h từ 1 item OCR.
-- Elite trả details = { {center={x,y}, bounding_box={x1,y1,x2,y2}, confidence=, recognized_text=}, ... }
-- XXTouch cũ trả x/y/w/h hoặc frame/rect. Hỗ trợ hết.
local function _ft_xywh(it)
    if type(it) ~= "table" then return nil end
    local x = it.x or it.left
    local y = it.y or it.top
    local w = it.w or it.width or (it.right and it.left and it.right - it.left)
    local h = it.h or it.height or (it.bottom and it.top and it.bottom - it.top)
    if not (x and y and w and h) then
        local f = it.frame or it.rect or it.bbox or it.bounding_box
        if type(f) == "table" then
            local fx = f.x or f.left or f[1] or f["1"]
            local fy = f.y or f.top or f[2] or f["2"]
            local fr = f.right or f[3] or f["3"]
            local fb = f.bottom or f[4] or f["4"]
            local fw = f.w or f.width or (fr and fx and fr - fx)
            local fh = f.h or f.height or (fb and fy and fb - fy)
            x, y, w, h = x or fx, y or fy, w or fw, h or fh
        end
    end
    if x and y and w and h then return x, y, w, h end
    -- Fallback: chỉ có center → bbox 10x10
    local c = it.center
    if type(c) == "table" then
        local cx = c.x or c[1] or c["1"]
        local cy = c.y or c[2] or c["2"]
        if cx and cy then return cx - 5, cy - 5, 10, 10 end
    end
    return nil
end

local function _ft_text(it)
    if type(it) ~= "table" then return tostring(it or "") end
    return tostring(it.text or it.recognized_text or it.string or "")
end

-- Danh sach ngon ngu Apple Vision (iOS15/16) cho screen.ocr_text.
-- en-US TRUOC: chu Latin ra sach; chu Nhat/Han... en-US tra rong -> roi xuong lang sau.
local _FT_OCR_LANGS = {
    "en-US", "ja-JP", "ko-KR", "zh-Hans", "zh-Hant",
    "vi-VN", "vi-VT",                    -- Viet (Apple co ban dung "vi-VT")
    "fr-FR", "de-DE", "es-ES", "it-IT", "pt-BR", "ru-RU", "th-TH",
}
local _FT_NLANG = #_FT_OCR_LANGS
-- Bảng signature theo THỨ TỰ CHUẨN:
--   1              : dạng bảng, TẤT CẢ ngôn ngữ trong 1 pass  (nhanh nhất)
--   2 .. 1+N       : dạng bảng, từng ngôn ngữ một            (build chỉ nhận 1 lang)
--   N+2            : positional legacy (level, timeout)      (XXTouch cũ)
--   N+3            : positional bare                          (XXTouch cũ)
local _FT_NSIG = _FT_NLANG + 3
local _ft_bestSig            -- nhớ signature đã đọc TRÚNG lần trước → lần sau thử trước
local _ft_table_ok           -- nil = chưa biết build có nhận dạng bảng không; true/false = đã biết
local _ft_table_fail = 0

local function _ft_ocr_call(idx, x1, y1, x2, y2, words)
    if idx <= _FT_NLANG + 1 then
        -- Dạng BẢNG (chuẩn Elite). Build nào không nhận thì bỏ qua ngay, khỏi
        -- gọi lại 15 lần cho mỗi lần scan.
        if _ft_table_ok == false then error("ocr_text: build khong nhan dang bang", 0) end
        return screen.ocr_text {
            left = x1, top = y1, right = x2, bottom = y2,
            languages = (idx == 1) and _FT_OCR_LANGS or { _FT_OCR_LANGS[idx - 1] },
            words = words,
            level = m.FT_OCR_LEVEL,
            timeout = m.FT_OCR_TIMEOUT,
        }
    elseif idx == _FT_NLANG + 2 then
        return screen.ocr_text(x1, y1, x2, y2, 1.0, 150)
    end
    return screen.ocr_text(x1, y1, x2, y2)
end

-- Chuẩn hoá kết quả trả về của screen.ocr_text thành (combined_text, items)
-- Hoist ra ngoài: bản cũ định nghĩa closure này LẠI mỗi lần gọi _ft_callOCR.
local function _ft_unpack(ra, rb)
    local txt, items, list = nil, nil, nil
    if type(ra) == "table" then
        list = ra
        local parts = {}
        for _, it in ipairs(ra) do
            local s = _ft_text(it)
            if s ~= "" then parts[#parts + 1] = s end
        end
        txt = table.concat(parts, " ")
    elseif type(ra) == "string" then
        txt = ra
    end
    if type(rb) == "table" then list = rb end
    if list then
        items = {}
        local debugged = false
        for _, it in ipairs(list) do
            if type(it) == "table" then
                local ix, iy, iw, ih = _ft_xywh(it)
                if ix then
                    items[#items + 1] = { text = _ft_text(it), x = ix, y = iy, w = iw, h = ih,
                                          confidence = it.confidence }
                elseif not debugged and m.FT_LOG then
                    debugged = true
                    local out = {}
                    for k, v in pairs(it) do
                        if type(v) == "table" then
                            local sub = {}
                            for k2, v2 in pairs(v) do
                                sub[#sub + 1] = string.format("[%s:%s]=%s:%s",
                                    tostring(k2), type(k2), tostring(v2), type(v2))
                            end
                            out[#out + 1] = string.format("%s={%s}", tostring(k), table.concat(sub, ","))
                        else
                            out[#out + 1] = string.format("%s=%s:%s", tostring(k), tostring(v), type(v))
                        end
                    end
                    nLog("[FT NORM FAIL] item: {" .. table.concat(out, ", ") .. "}")
                end
            end
        end
        if #items == 0 then items = nil end
    end
    return txt, items
end

-- Gọi screen.ocr_text quét mọi ngôn ngữ Vision hỗ trợ.
-- keyword (ĐÃ normalize): nếu truyền, ưu tiên lang nào đọc ra ĐÚNG keyword.
-- Return: combined_text (string), items (array of {text,x,y,w,h}) hoặc nil
local function _ft_callOCR(x1, y1, x2, y2, keyword, rawText)
    local has_kw = (keyword ~= nil and keyword ~= "")
    local words = (m.FT_USE_WORDS and rawText and rawText ~= "") and { tostring(rawText) } or nil
    -- Chỉ đảo thứ tự khi CÓ keyword: không keyword thì giữ nguyên hành vi cũ
    -- (lấy kết quả đầu tiên khác rỗng theo đúng thứ tự chuẩn).
    local first = has_kw and _ft_bestSig or nil
    local fb_txt, fb_info, fb_rank

    for step = 1, _FT_NSIG do
        local idx
        if not first then
            idx = step
        elseif step == 1 then
            idx = first
        elseif step <= first then
            idx = step - 1
        else
            idx = step
        end

        local is_table_sig = (idx <= _FT_NLANG + 1)
        local ok, ra, rb = pcall(_ft_ocr_call, idx, x1, y1, x2, y2, words)
        if is_table_sig then
            -- Học 1 lần xem build có nhận dạng bảng không (cần 2 lần lỗi liên tiếp
            -- mới kết luận, tránh 1 lỗi nhất thời làm tắt vĩnh viễn dạng chuẩn).
            if ok then
                _ft_table_ok, _ft_table_fail = true, 0
            elseif _ft_table_ok ~= true then
                _ft_table_fail = _ft_table_fail + 1
                if _ft_table_fail >= 2 then _ft_table_ok = false end
            end
        end
        if ok then
            local txt, info = _ft_unpack(ra, rb)
            -- Signature "phủ toàn bộ": idx 1 = mọi ngôn ngữ trong 1 pass;
            -- idx >= N+2 = dạng positional dùng mặc định của build.
            local full_cover = (idx == 1) or (idx >= _FT_NLANG + 2)
            if txt and txt ~= "" then
                if not has_kw then return txt, info end
                if _ft_isMatch(_ft_normalize(txt), keyword, nil) then
                    _ft_bestSig = idx       -- nhớ để lần sau khỏi quét lại toàn bộ signature
                    return txt, info
                end
                -- Fallback: giữ kết quả có THỨ HẠNG CHUẨN nhỏ nhất → giống hệt bản cũ
                if not fb_txt or idx < fb_rank then
                    fb_txt, fb_info, fb_rank = txt, info, idx
                end
                -- Pass phủ toàn bộ ĐÃ đọc ra chữ mà vẫn không khớp → quét thêm từng
                -- ngôn ngữ gần như vô ích nhưng tốn thêm ~14 lần OCR. Đây là đường đi
                -- PHỔ BIẾN NHẤT (vòng chờ text chưa xuất hiện) nên cắt ở đây là chỗ
                -- giảm lag lớn nhất. Bật m.FT_DEEP_SCAN = true để quét đủ như bản cũ.
                if not m.FT_DEEP_SCAN and full_cover then break end
            elseif not m.FT_DEEP_SCAN and full_cover and (idx > 1 or _ft_table_ok == true) then
                -- Pass phủ toàn bộ chạy OK mà KHÔNG ra chữ nào → màn thực sự không có
                -- chữ trong vùng đó; quét tiếp từng ngôn ngữ cũng vậy.
                break
            end
        end
    end
    return (fb_txt or ""), fb_info
end

-- Tìm vị trí click chữ ĐẦU keyword (đã normalize) trong items
-- Return: cx, cy, item (item OCR matched, để random offset trong bbox)
local function _ft_findClickPos(keyword, info, opts)
    if type(info) ~= "table" or #info == 0 then return nil end
    local n = #info
    -- Normalize 1 LẦN cho mỗi item. Bản cũ normalize lại bên trong vòng gom cụm
    -- → O(n²) lần chạy _ft_removeTone (mỗi lần 67 gsub).
    local norms = {}
    for k = 1, n do norms[k] = _ft_normalize(info[k].text or "") end

    -- Match item đơn → click ước lượng vị trí chữ đầu theo char-index
    for k = 1, n do
        local item, item_norm = info[k], norms[k]
        if _ft_isMatch(item_norm, keyword, opts) then
            local cy = math.floor(item.y + item.h / 2)
            local kw_first = keyword:match("(%S+)") or keyword
            local s, e = item_norm:find(kw_first, 1, true)
            if s then
                -- FIX toạ độ: bản cũ chia theo BYTE (#item_norm) nên chữ Nhật/Việt
                -- (2-3 byte/ký tự) tính lệch tâm → tap trật chữ. Giờ quy về SỐ KÝ TỰ.
                local total = _u8count(item_norm)
                if total > 0 then
                    local before = _u8count(item_norm:sub(1, s - 1))
                    local inside = _u8count(item_norm:sub(s, e))
                    local cx = math.floor(item.x + item.w * ((before + inside / 2) / total))
                    if cx < item.x then cx = math.floor(item.x) end
                    if cx > item.x + item.w then cx = math.floor(item.x + item.w) end
                    return cx, cy, item
                end
            end
            return math.floor(item.x + item.w / 2), cy, item
        end
    end

    -- Sliding window: gom item kề nhau (cùng dòng, gap ≤ 60px) → click item ĐẦU cụm
    local MAX_GAP = 60
    for i = 1, n do
        local buf = ""
        for j = i, n do
            local it = info[j]
            if j > i then
                local prev = info[j - 1]
                local gap = it.x - (prev.x + prev.w)
                local yDiff = math.abs(it.y - prev.y)
                if gap > MAX_GAP or yDiff > prev.h then break end
            end
            buf = (buf == "") and norms[j] or (buf .. " " .. norms[j])
            if _ft_isMatch(buf, keyword, opts) then
                -- item ĐẦU cụm (bản cũ dựng hẳn 1 bảng cluster chỉ để lấy phần tử [1])
                local first = info[i]
                return math.floor(first.x + first.w / 2),
                       math.floor(first.y + first.h / 2),
                       first
            end
        end
    end
    return nil
end

-- Core: tìm 1 text trong 1 region. Return: ok, cx, cy, item
function m.findTextCore(text, region, options)
    options = options or {}
    if type(region) ~= "table" then return false end
    local x1, y1, x2, y2 = tonumber(region[1]), tonumber(region[2]), tonumber(region[3]), tonumber(region[4])
    if not (x1 and y1 and x2 and y2) then
        nLog("[FT] region không hợp lệ → bỏ qua")
        return false
    end
    -- chống crash + quét đúng vùng khi caller lỡ đảo toạ độ
    if x1 > x2 then x1, x2 = x2, x1 end
    if y1 > y2 then y1, y2 = y2, y1 end
    x1, y1, x2, y2 = math.floor(x1), math.floor(y1), math.floor(x2), math.floor(y2)

    local keyword = _ft_normalize(text)
    if keyword == "" then
        -- keyword rỗng thì chắc chắn không match → khỏi tốn nguyên lượt OCR
        return false
    end

    local txt, info = _ft_callOCR(x1, y1, x2, y2, keyword, text)
    local fullText = _ft_normalize(txt)

    -- Log nhẹ: findTextCore là hot-path. Dump full OCR mỗi lần scan làm sys.log
    -- phình nhanh + I/O lag trên iPhone 6s → cắt ocr=%q ở 120 ký tự.
    -- Đặt m.FT_LOG = false để tắt hẳn khi chạy production.
    if m.FT_LOG then
        local _logocr = tostring(txt or "")
        if #_logocr > 120 then _logocr = _logocr:sub(1, 120) .. "..." end
        nLog(string.format("[FT] text=%q | region=(%d,%d,%d,%d) | norm_kw=%q | ocr=%q | items=%d",
            tostring(text), x1, y1, x2, y2, keyword, _logocr,
            type(info) == "table" and #info or 0))
    end

    if fullText == "" then return false end
    if not _ft_isMatch(fullText, keyword, options) then return false end

    -- Lọc theo độ tin cậy OCR nếu caller yêu cầu (details.confidence: 0.0–1.0)
    if options.minConfidence and type(info) == "table" then
        local kept = {}
        for _, it in ipairs(info) do
            if type(it.confidence) ~= "number" or it.confidence >= options.minConfidence then
                kept[#kept + 1] = it
            end
        end
        info = kept
    end

    local cx, cy, item = _ft_findClickPos(keyword, info, options)
    if not cx then
        nLog("[FT] match text nhưng KHÔNG có toạ độ item → bỏ qua")
        return false
    end
    -- Random offset trong bounding box (kẹp trong bbox để không trật)
    if options.randomOffset and item then
        local off = options.offsetRange or 8
        local nx = cx + math.random(-off, off)
        local ny = cy + math.random(-off, off)
        cx = math.floor(math.max(item.x + 2, math.min(item.x + item.w - 2, nx)))
        cy = math.floor(math.max(item.y + 2, math.min(item.y + item.h - 2, ny)))
    end
    if m.FT_LOG then
        nLog(string.format("[FT] CLICK pos=(%d,%d) text=%q", cx, cy, tostring(text)))
    end
    return true, cx, cy, item
end

-- Khoá cache theo GIÁ TRỊ toạ độ vùng.
-- FIX: bản cũ so sánh r == cached.region tức so ĐỊA CHỈ table, mà caller (vd
-- m.wait_text) dựng bảng region MỚI mỗi lần gọi → không bao giờ trúng → toàn
-- bộ cơ chế cache là code chết.
local function _regionKey(r)
    return tostring(r[1]) .. "," .. tostring(r[2]) .. "," .. tostring(r[3]) .. "," .. tostring(r[4])
end

-- Multi text + multi region dispatcher với timeout/interval + cache last position
local function _ft_dispatch(texts, regions, options)
    if type(texts) == "string" then texts = { texts } end
    if type(texts) ~= "table" or #texts == 0 then return false end
    if type(regions) ~= "table" then
        local w, h = _screen_size()          -- bản cũ hardcode 750x1334 → máy màn to bị hụt vùng quét
        regions = { { 0, 0, w, h } }
    end
    if type(regions[1]) == "number" then regions = { regions } end
    if #regions == 0 then return false end
    options = options or {}

    local timeout      = tonumber(options.timeout) or 0
    local interval     = tonumber(options.interval) or 300
    local scanRetry    = tonumber(options.scanRetry) or 2
    local scanInterval = tonumber(options.scanInterval) or 150
    if interval < 50 then interval = 50 end
    if scanRetry < 1 then scanRetry = 1 end

    -- Tính trước ngoài vòng lặp (bản cũ normalize + dựng bảng order lại mỗi vòng)
    local nt_list, rkeys = {}, {}
    for i = 1, #texts do nt_list[i] = _ft_normalize(texts[i]) end
    for i = 1, #regions do rkeys[i] = _regionKey(regions[i]) end
    local nr = #regions
    local elapsed = 0

    while true do
        for ti = 1, #texts do
            local t, nt = texts[ti], nt_list[ti]
            local cached = _ftCache[nt]
            local ck = cached and cached.rkey
            local hit
            if ck then
                for k = 1, nr do
                    if rkeys[k] == ck then
                        hit = k
                        break
                    end
                end
            end
            -- Duyệt vùng: vùng đã trúng lần trước lên đầu, phần còn lại giữ thứ tự
            for step = 1, nr do
                local k
                if not hit then
                    k = step
                elseif step == 1 then
                    k = hit
                elseif step <= hit then
                    k = step - 1
                else
                    k = step
                end
                local r = regions[k]
                for attempt = 1, scanRetry do
                    local ok, cx, cy, item = m.findTextCore(t, r, options)
                    if ok then
                        if _ftCacheN > 200 then _ftCache, _ftCacheN = {}, 0 end
                        _ftCache[nt] = { x = cx, y = cy, rkey = rkeys[k] }
                        _ftCacheN = _ftCacheN + 1
                        return true, cx, cy, t, item, r
                    end
                    if attempt < scanRetry then sys.msleep(scanInterval) end
                end
            end
        end
        if timeout <= 0 or elapsed >= timeout then break end
        sys.msleep(interval)
        elapsed = elapsed + interval
    end
    return false
end

-- Click + verify (default: text cũ phải biến mất; nếu options.verifyText thì chờ text mới xuất hiện)
local function _ft_clickVerify(cx, cy, originalText, region, options)
    options = options or {}
    local maxRetry = tonumber(options.maxRetryClick) or 1
    for attempt = 0, maxRetry do
        pcall(touch.tap, cx, cy)
        sys.msleep(math.random(50, 120))
        if not options.verify then return true end
        sys.msleep(tonumber(options.verifyDelay) or 500)
        local vRegion = options.verifyRegion or region
        if type(vRegion) ~= "table" then
            nLog("[FT] không có vùng verify → coi như click xong")
            return true
        end
        local vText = options.verifyText or originalText
        local v = _ft_normalize(vText)
        local txt = _ft_callOCR(vRegion[1], vRegion[2], vRegion[3], vRegion[4], v, vText)
        local full = _ft_normalize(txt)
        if options.verifyText then
            if full:find(v, 1, true) then
                nLog("[FT] verify OK: text mới '" .. tostring(vText) .. "' xuất hiện")
                return true
            end
        else
            if not full:find(v, 1, true) then
                nLog("[FT] verify OK: text cũ '" .. tostring(originalText) .. "' biến mất")
                return true
            end
        end
        nLog(string.format("[FT] verify FAIL #%d (kw=%q) → retry click", attempt + 1, tostring(v)))
    end
    return false
end

-- ==================== PUBLIC API (BACKWARD COMPAT) ====================
-- Smart-detect signature:
--   OLD: (text, x1, y1, x2, y2[, tapDelay])  -- arg2 là number
--   NEW: (texts, regions, options)            -- arg2 là table
-- (nhận tham số trực tiếp thay vì {...} → bớt 1 bảng cấp phát mỗi lần gọi)

function m.Check_findTextAndClick(a1, a2, a3, a4, a5)
    local texts, regions, options
    if type(a2) == "number" then
        texts = a1
        regions = { a2, a3, a4, a5 }
        options = {}
    else
        texts, regions, options = a1, a2, a3 or {}
    end
    local ok, cx, cy, mtext = _ft_dispatch(texts, regions, options)
    -- Multi-return: caller cũ `if x then` lấy boolean; caller mới `local b, info = ...` lấy table
    return ok, { found = ok or false, x = cx, y = cy, text = mtext }
end

function m.findTextAndClick(a1, a2, a3, a4, a5, a6)
    local texts, regions, options
    if type(a2) == "number" then
        -- OLD: backward compat → tap thẳng, không verify, không random
        texts = a1
        regions = { a2, a3, a4, a5 }
        options = { verify = false, randomOffset = false, tapDelay = a6 or 200 }
    else
        -- NEW: full spec defaults (verify + random offset bật mặc định)
        texts = a1
        regions = a2
        options = a3 or {}
        if options.verify == nil then options.verify = true end
        if options.randomOffset == nil then options.randomOffset = true end
        if options.maxRetryClick == nil then options.maxRetryClick = 2 end
    end
    local ok, cx, cy, mtext, _, r = _ft_dispatch(texts, regions, options)
    if not ok then return false end
    if options.verify then
        return _ft_clickVerify(cx, cy, mtext, r, options)
    end
    pcall(touch.tap, cx, cy)
    sys.msleep(options.tapDelay or math.random(50, 120))
    return true
end

-- Backward compat wrapper cho code khác có thể gọi _findTextCore
function m._findTextCore(searchText, x1, y1, x2, y2)
    local ok, cx, cy = m.findTextCore(searchText, { x1, y1, x2, y2 }, {})
    if ok then return true, cx, cy end
    return false
end

-- ═════════════════════════════════════════════════════════════════════════
--  VPN / MISC
-- ═════════════════════════════════════════════════════════════════════════

-- Lệnh mẫu: xem Lệnh_main_2.md cùng thư mục
function m.vpn(mode)
    -- Check trạng thái hiện tại (XXTouch + XXTE Elite đều có device.is_vpn_on)
    local ok_st, on_now = pcall(device.is_vpn_on)
    if not ok_st then on_now = false end

    if mode == 1 then
        -- Bật: retry tối đa 3 lần, mỗi lần delay rồi verify
        if on_now then
            sys.toast("VPN đã bật")
            return true
        end
        local max_try = 3
        for attempt = 1, max_try do
            pcall(device.turn_on_vpn)
            sys.msleep(4000)
            local ok, st = pcall(device.is_vpn_on)
            if ok and st == true then
                sys.toast("Bật VPN OK (lần " .. attempt .. ")")
                sys.msleep(5000)
                return true
            end
            if attempt < max_try then
                sys.toast("VPN chưa lên, thử lại " .. (attempt + 1) .. "/" .. max_try)
                sys.msleep(500)
            end
        end
        m.showtoast_view("KHÔNG BẬT ĐƯỢC VPN sau " .. max_try .. " lần", 5)
        return false
    else
        -- Tắt (mặc định khi không truyền mode hoặc mode != 1)
        if not on_now then
            sys.toast("VPN đã tắt")
            return true
        end
        pcall(device.turn_off_vpn)
        sys.msleep(1500)
        local ok, st = pcall(device.is_vpn_on)
        local result = ok and st == false
        sys.toast(result and "Tắt VPN" or "Tắt VPN thất bại")
        return result
    end
end

function m.add_cofig_shadowrocket()
    local url = "https://nguyenhoaqn2025.com/uploads/qDO0kzFnxJFrTf1oFHOM5OW1Fxz2Fg/default.conf"
    local install_url = "shadowrocket://add/sub?url=" .. url

    pcall(app.open_url, install_url)
    sys.msleep(1000)
    m.waitcolorText(580, 100, 0x2473bd, 11, 1, "open shadowrocket")
    touch.tap(280, 1282) -- Config
    sys.msleep(1500)
    touch.tap(694, 84) -- +
    sys.msleep(2000)
    --sys.input_text(url)
    sys.msleep(1000)
    touch.tap(519, 584) -- Download
    sys.msleep(3000)
end

function m.string_trim(str)
    if not str then return "" end
    return tostring(str):match("^%s*(.-)%s*$")
end

-- Bóc tham số dùng chung cho colorgiong / colorkhac (bản cũ chép nguyên khối 2 lần)
local function _color_list(...)
    local args = { ... }
    local list = args
    if #args == 1 and type(args[1]) == "table" then
        if type(args[1][1]) == "table" then
            list = args[1]
        else
            list = { args[1] }
        end
    elseif type(args[1]) == "number" then
        -- Dang colorgiong(x, y, color) -> 1 diem (giong waitcolorText). Tranh v[1] tren so.
        list = { args }
    end
    return list
end

function m.colorgiong(...)
    for _, v in ipairs(_color_list(...)) do
        if type(v) ~= "table" then return false end
        local ok, c = pcall(screen.get_color, v[1], v[2])
        if not ok or c ~= v[3] then return false end
    end
    return true
end

function m.colorkhac(...)
    for _, v in ipairs(_color_list(...)) do
        if type(v) ~= "table" then return false end
        local ok, c = pcall(screen.get_color, v[1], v[2])
        if not ok or c == v[3] then return false end
    end
    return true
end

function m.randomString(t)
    t = tonumber(t) or 5
    local chars = "abcdefghijklmnopqrstuvwxyz0123456789"
    local s = {}
    for _ = 1, t do
        local r = math.random(#chars)
        s[#s + 1] = chars:sub(r, r)
    end
    return table.concat(s)
end

function m.debug_log(text)
    sys.alert(text)
    os.exit()
end

function m.Click(x, y)
    local tdown, tup = _touch_api()
    local rx = x + math.random(-3, 3)
    local ry = y + math.random(-3, 3)
    local use_second = math.random(1, 100) <= 40
    -- Bọc pcall: lỗi giữa chừng ở bản cũ vừa crash script vừa để lại ngón tay
    -- "dính" trên màn hình → mọi thao tác sau đó đều sai.
    local ok = pcall(function()
        tdown(1, rx, ry)
        if use_second then
            tdown(2, rx + math.random(-10, 10), ry + math.random(-10, 10))
        end
        for _ = 1, math.random(2, 5) do
            rx = rx + math.random(-1, 1)
            ry = ry + math.random(-1, 1)
            touch.move(1, rx, ry)
            if use_second then
                touch.move(2, rx + math.random(-2, 2), ry + math.random(-2, 2))
            end
            sys.msleep(math.random(5, 15))
        end
        sys.msleep(math.random(20, 60))
        if use_second then
            tup(2, rx, ry)
            sys.msleep(math.random(5, 20))
        end
        tup(1, rx, ry)
    end)
    if not ok then
        if use_second then pcall(tup, 2, rx, ry) end
        pcall(tup, 1, rx, ry)
    end
    sys.msleep(math.random(40, 100))
end

function m.atrim(str)
    if not str then return "" end
    -- FIX: bản cũ dùng "[%z\1-\31]". Lua 5.3 đã BỎ lớp %z nên %z bị hiểu là
    -- CHỮ 'z' → atrim ăn mất mọi chữ z trong chuỗi (vd "Nguyenz" -> "Nguyen").
    -- "[\0-\31]" mới đúng ý ban đầu (mọi ký tự điều khiển) và chạy đúng ở mọi bản Lua.
    str = tostring(str):gsub("[\0-\31]", ""):match("^%s*(.-)%s*$")
    if str:find("=") and str:find(";") then
        str = str:gsub("%s*;%s*", ";")
    else
        str = str:gsub("%s+", " ")
    end
    return str
end

function m.wait_text(txt, x, y, x1, y1, timeout, click, show_toast)
    local texts = (type(txt) == "table") and txt or { txt }
    local regions
    if type(x) == "table" then
        regions = x
        timeout = y
        click = x1
        show_toast = y1
    else
        regions = { { x, y, x1, y1 } }
    end
    if type(regions[1]) == "number" then regions = { regions } end   -- chống crash khi truyền 1 vùng phẳng
    local pair_by_index = type(txt) == "table" and #texts == #regions and #texts > 1

    -- hoist: bản cũ table.concat lại mảng texts MỖI giây trong vòng chờ
    local lbl = {}
    for i = 1, #texts do lbl[i] = tostring(texts[i]) end
    local label = table.concat(lbl, "|")

    local loops = tonumber(timeout) or 10
    for i = 1, loops do
        if pair_by_index then
            for k = 1, #texts do
                local t, r = texts[k], regions[k]
                if type(r) == "table" then
                    if click then
                        if m.findTextAndClick(t, r[1], r[2], r[3], r[4]) then return true, t end
                    else
                        if m.Check_findTextAndClick(t, r[1], r[2], r[3], r[4]) then return true, t end
                    end
                end
            end
        else
            for _, t in ipairs(texts) do
                for _, r in ipairs(regions) do
                    if type(r) == "table" then
                        if click then
                            if m.findTextAndClick(t, r[1], r[2], r[3], r[4]) then return true, t end
                        else
                            if m.Check_findTextAndClick(t, r[1], r[2], r[3], r[4]) then return true, t end
                        end
                    end
                end
            end
        end
        if show_toast ~= false then
            -- FIX API: sys.toast(content[, orientation]) — tham số 2 là HƯỚNG XOAY,
            -- không phải thời lượng. Bản cũ truyền 2 → toast bị xoay trên Elite.
            sys.toast("wait text : " .. label .. "|" .. i)
        end
        sys.msleep(1000)
    end
    return false
end
----m.wait_text("hello", {{0,0,500,300}, {0,300,500,600}}, 10, true)
---m.wait_text("hello", 0, 0, 500, 500, 10, true)

function m.sleep(ms)
    ms = tonumber(ms) or 0
    local jitter = math.random(1, 50)
    if math.random(0, 1) == 0 then jitter = -jitter end
    local t = ms + jitter
    if t < 0 then t = 0 end
    sys.msleep(t)
end

function m.alert(...) return sys.alert(...) end

-- Tim mau (1 mau hoac list nhieu mau) trong vung [x1,y1 -> x2,y2], click neu thay. step mac dinh 5px.
function m.findColorAndClick(color, x1, y1, x2, y2, step)
    step = tonumber(step) or 5
    if step < 1 then step = 1 end
    local list = (type(color) == "table") and color or { color }
    -- Tra bảng O(1) thay vì lặp tuyến tính danh sách màu cho TỪNG pixel
    local want = {}
    for _, target in ipairs(list) do want[target] = true end

    -- screen.keep(): chụp framebuffer 1 lần, mọi get_color sau đó đọc từ cache.
    -- Bản cũ mỗi pixel là 1 lần đọc màn → vùng full màn step=5 ≈ 40.000 lần đọc.
    local kept = _screen_keep()
    local fx, fy
    for y = y1, y2, step do
        for x = x1, x2, step do
            local ok, c = pcall(screen.get_color, x, y)
            if ok and want[c] then
                fx, fy = x, y
                break
            end
        end
        if fx then break end
    end
    if kept then _screen_unkeep() end      -- LUÔN nhả keep, tránh kẹt màn hình đóng băng

    if fx then
        touch.tap(fx, fy)
        return true
    end
    return false
end

function m.Refresh_Tips()
    pcall(app.run, "com.apple.tips")
    m.sleep(2000)
    -- tap "Refresh" trong Tips -> kich respring (SpringBoard restart)
    m.wait_text("Refresh", 43, 345, 220, 741, 21, true)

    -- Doi iPhone respring XONG: SpringBoard tat roi bat lai. Dau hieu chac
    -- chan: sau respring iOS hien MAN KHOA -> device.is_screen_locked tra
    -- OK + true. Poll toi da ~90s, pcall guard. KHONG vo han.
    m.sleep(5000)                                  -- respring bat dau
    local resprung = false
    for _ = 1, 90 do
        local ok_lk, locked = pcall(device.is_screen_locked)
        if ok_lk and locked == true then
            resprung = true
            break
        end
        m.sleep(1000)
    end
    sys.log("Refresh_Tips: respring " .. (resprung and "DONE" or "timeout"))
    m.sleep(3000)                                  -- cho SpringBoard on dinh

    -- Unlock man lai (sau respring man bi khoa). NOJB: device.unlock_screen()
    -- KHONG truyen password (password chi chay full-JB - handbook XXTouch).
    for _ = 1, 5 do
        local ok_lk, locked = pcall(device.is_screen_locked)
        if ok_lk and locked == false then break end
        pcall(device.unlock_screen)
        m.sleep(2000)
    end
end

-- Bản cũ khai báo Refresh_Tips là hàm GLOBAL (rò ra _G). Giữ alias global để
-- caller cũ không gãy, nhưng hàm thật nằm trong module.
Refresh_Tips = m.Refresh_Tips

return m
