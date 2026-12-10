--[[
  DEVICE PROXY MANAGER — XTouch Agent  (agent.lua)
  ---------------------------------------------------------------------------
  Script ĐỘC LẬP, không đụng script XTouch đang dùng. Server render file này
  (điền các giá trị __...__) rồi:
    * ONESHOT : server tự gửi qua /spawn khi máy ONLINE và RẢNH, chạy 1 task rồi thoát.
    * LOOP    : người dùng cài tay để chạy liên tục (chiếm slot script XTouch!).
  Luồng: xác thực -> lấy task của CHÍNH device -> kiểm Task ID -> kiểm proxy
        -> chọn handler -> Add Proxy -> thu bằng chứng -> gửi kết quả về server.
  Server mới là bên QUYẾT ĐỊNH SUCCESS (đối chiếu bằng chứng), agent không tự báo thành công.
  KHÔNG ghi mật khẩu proxy vào log.
]]

local CFG = {
  server   = "__SERVER_URL__",
  deviceId = "__DEVICE_ID__",
  token    = "__DEVICE_TOKEN__",
  mode     = "__MODE__",          -- ONESHOT | LOOP
  poll     = __POLL_SECONDS__,    -- giây giữa 2 lần hỏi task (LOOP)
  timeout  = __TIMEOUT_SECONDS__, -- timeout mỗi request
  retries  = 3,
  version  = "dpm-agent/1.0",
}
-- Lưu log + danh sách Task ID đã chạy trong thư mục dữ liệu XTouch (Lua io.open ghi được).
-- KHÔNG dùng shell để tạo thư mục: trên Dopamine roothide, shell nhìn hệ thống file qua /rootfs
-- nên đường dẫn shell tạo ra không trùng với đường dẫn Lua thấy.
local LOG_FILE  = "/var/mobile/Media/1ferver/dpm_agent.log"
local DONE_FILE = "/var/mobile/Media/1ferver/dpm_done_tasks.txt"

local function sh(cmd)
  local ok, out = pcall(function()
    local p = io.popen(cmd .. " 2>&1"); local s = p:read("*a"); p:close(); return s
  end)
  return ok and out or ""
end
-- Máy KHÔNG jailbreak (chỉ TrollStore) không có /bin/sh: io.popen trả nil -> phải dùng Lua thuần.
local HAS_SHELL = sh("echo dpm_ok"):find("dpm_ok", 1, true) ~= nil

-- Base64 bằng Lua thuần (không cần lệnh base64 của shell).
local B64C = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
local function b64encode(data)
  local out = {}
  for i = 1, #data, 3 do
    local a, b, c = data:byte(i, i + 2)
    local n = (a << 16) | ((b or 0) << 8) | (c or 0)
    out[#out + 1] = B64C:sub((n >> 18) + 1, (n >> 18) + 1) .. B64C:sub(((n >> 12) & 63) + 1, ((n >> 12) & 63) + 1)
      .. (b and B64C:sub(((n >> 6) & 63) + 1, ((n >> 6) & 63) + 1) or "=")
      .. (c and B64C:sub((n & 63) + 1, (n & 63) + 1) or "=")
  end
  return table.concat(out)
end
-- Danh sách server Shadowrocket RỖNG (đúng kiểu gốc NSMutableArray, dạng XML plist — đã kiểm chứng app đọc được).
local SR_EMPTY_LIST = [[<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>$archiver</key><string>NSKeyedArchiver</string>
<key>$objects</key><array>
<string>$null</string>
<dict><key>$class</key><dict><key>CF$UID</key><integer>2</integer></dict><key>NS.objects</key><array/></dict>
<dict><key>$classes</key><array><string>NSMutableArray</string><string>NSArray</string><string>NSObject</string></array><key>$classname</key><string>NSMutableArray</string></dict>
</array>
<key>$top</key><dict><key>root</key><dict><key>CF$UID</key><integer>1</integer></dict></dict>
<key>$version</key><integer>100000</integer>
</dict></plist>]]

local function read_file_b64(path)
  local f = io.open(path, "rb")
  if f then local s = f:read("*a"); f:close(); return b64encode(s or "") end
  if HAS_SHELL then return (sh("base64 < '" .. path .. "'"):gsub("%s+", "")) end
  return ""
end

local function now() return os.date("%Y-%m-%d %H:%M:%S") end
local function log(msg)
  local f = io.open(LOG_FILE, "a")
  if f then f:write(now() .. " " .. tostring(msg) .. "\n"); f:close() end
end
local function sleep_ms(ms) sys.msleep(ms) end

-------------------------------------------------------------------- HTTP
local function headers()
  return { ["Content-Type"] = "application/json", ["X-Device-Id"] = CFG.deviceId, ["X-Device-Token"] = CFG.token, ["User-Agent"] = CFG.version }
end
-- Gọi server, có RETRY khi lỗi mạng/5xx. Trả code, bảng JSON (hoặc nil).
local function api(method, path, body)
  local url = CFG.server .. path
  for i = 1, CFG.retries do
    local ok, c, h, b = pcall(function()
      if method == "GET" then return http.get(url, CFG.timeout, headers())
      else return http.post(url, CFG.timeout, headers(), json.encode(body or {})) end
    end)
    if ok and c and c > 0 and c < 500 then
      local okj, data = pcall(json.decode, b or "")
      return c, (okj and data or nil)
    end
    log("NET retry " .. i .. " " .. method .. " " .. path .. " code=" .. tostring(c))
    sleep_ms(1500 * i)
  end
  return 0, nil
end

------------------------------------------------------------- task dedupe
local function done_has(uid)
  local f = io.open(DONE_FILE, "r"); if not f then return false end
  local s = f:read("*a"); f:close()
  return s:find("\n" .. uid .. "\n", 1, true) ~= nil or s:sub(1, #uid + 1) == uid .. "\n"
end
local function done_add(uid)
  local f = io.open(DONE_FILE, "a"); if f then f:write(uid .. "\n"); f:close() end
end

------------------------------------------------------- Shadowrocket handler
-- Tìm nút "Mở" (chữ xanh) của hộp thoại iOS "Mở trong ...?" và bấm.
local function tap_open_dialog()
  local w, h = screen.size()
  screen.keep()
  local fx, fy
  for y = math.floor(h * 0.40), math.floor(h * 0.68), 2 do
    for x = math.floor(w * 0.60), math.floor(w * 0.76), 2 do
      local c = screen.get_color(x, y)
      local r, g, b = (c >> 16) & 255, (c >> 8) & 255, c & 255
      if b > 200 and r < 80 and g > 90 and g < 160 then fx, fy = x, y + 10; break end
    end
    if fx then break end
  end
  screen.unkeep()
  if fx then local k = touch.on(fx, fy); sleep_ms(120); k:off(); return true end
  return false
end

local function sr_group_dir()
  -- 1) API XTouch (chạy cả máy jailbreak lẫn chỉ TrollStore)
  local ok, gi = pcall(app.group_info, "com.liguangming.Shadowrocket")
  if ok and type(gi) == "table" and type(gi["group.com.liguangming.Shadowrocket"]) == "string" then
    return gi["group.com.liguangming.Shadowrocket"]
  end
  -- 2) Shell (máy jailbreak)
  if HAS_SHELL then
    local p = sh("grep -l -a -i 'group.com.liguangming.Shadowrocket' /private/var/mobile/Containers/Shared/AppGroup/*/.com.apple.mobile_container_manager.metadata.plist | head -1")
    p = p:gsub("%s+$", "")
    if p ~= "" then return p:match("^(.*)/[^/]+$") end
  end
  -- 3) Quét bằng lfs + plist.read
  local okl, lfs = pcall(require, "lfs")
  if not (okl and lfs) then return nil end
  local base = "/private/var/mobile/Containers/Shared/AppGroup"
  local _, found = pcall(function()
    for name in lfs.dir(base) do
      if name ~= "." and name ~= ".." then
        local okp, m = pcall(plist.read, base .. "/" .. name .. "/.com.apple.mobile_container_manager.metadata.plist")
        if okp and type(m) == "table" and m.MCMMetadataIdentifier == "group.com.liguangming.Shadowrocket" then return base .. "/" .. name end
      end
    end
    return nil
  end)
  return found
end

local function handle_shadowrocket(t)
  local okb, bpath = pcall(app.bundle_path, t.payload.bundleId)
  local dir = sr_group_dir()
  if not dir then
    if okb and bpath then return nil, "APP_NOT_OPENED", "Shadowrocket đã cài nhưng chưa có dữ liệu — mở Shadowrocket 1 lần rồi Retry." end
    return nil, "APP_NOT_INSTALLED", "Không tìm thấy Shadowrocket trên máy."
  end
  local file = dir .. "/ServerManager"
  local prefs = dir .. "/Library/Preferences/group.com.liguangming.Shadowrocket.plist"
  local function read_cfg() return read_file_b64(file) end
  local beforeClear = read_cfg()
  local cleared = false
  -- XOÁ NHANH server cũ: Shadowrocket không có URL scheme xoá -> tắt app, ghi danh sách RỖNG
  -- (NSKeyedArchiver NSMutableArray trống), mở lại. ~4s bất kể bao nhiêu server. Nhóm Subscribe không nằm ở file này.
  if t.payload.clearBefore then
    pcall(app.quit, t.payload.bundleId); sleep_ms(1000)
    local f = io.open(file, "wb")
    if f then f:write(SR_EMPTY_LIST); f:close(); cleared = true end
    log("SR clear_before ok=" .. tostring(cleared) .. " removed_bytes=" .. #beforeClear)
  end
  local before = read_cfg()
  log("SR dir=" .. dir .. " shell=" .. tostring(HAS_SHELL) .. " before_len=" .. #before .. " front=" .. tostring(app.front_bid()))
  pcall(function() app.run(t.payload.bundleId) end)
  sleep_ms(2500)
  log("SR front_after_run=" .. tostring(app.front_bid()))
  if HAS_SHELL and sh("which uiopen"):find("uiopen", 1, true) then
    local uo = sh("uiopen --url '" .. t.payload.importUrl .. "'; echo rc=$?")
    log("SR uiopen " .. uo:gsub("%s+", " "))
  else
    -- Máy không jailbreak: mở URL bằng API XTouch (iOS có thể hỏi "Mở trong Shadowrocket?" -> tự bấm Mở bên dưới)
    local oko, r = pcall(app.open_url, t.payload.importUrl)
    log("SR app.open_url ok=" .. tostring(oko) .. " r=" .. tostring(r))
  end
  local after = before
  local tapped = 0
  for i = 1, 20 do
    sleep_ms(600)
    if tap_open_dialog() then tapped = tapped + 1 end
    after = read_cfg()
    if after ~= before then sleep_ms(800); after = read_cfg(); break end
  end
  log("SR task " .. t.taskId .. " cfg_changed=" .. tostring(after ~= before) .. " dialog_taps=" .. tapped .. " after_len=" .. #after)

  -- CHỌN LÀM SERVER CHÍNH. Server mới có weight lớn nhất -> luôn ở DÒNG ĐẦU "Máy chủ Cục bộ".
  -- Đã clear thì chỉ còn 1 server và Shadowrocket tự chọn; chưa clear thì bấm dòng đầu.
  local selected = { uuid = nil, row1Dot = false }
  if after ~= before and t.payload.selectAsMain then
    local w, h = screen.size()
    local rx, ry = math.floor(w * 50 / 750), math.floor(h * 703 / 1334)
    local function dot_on()
      local c = screen.get_color(rx, ry); local r, g, b = (c >> 16) & 255, (c >> 8) & 255, c & 255
      return r > 220 and g > 110 and g < 180 and b < 60
    end
    local function sel_uuid() local okp, p = pcall(plist.read, prefs); return okp and type(p) == "table" and p["group.com.liguangming.SelectedServerUUID"] or nil end
    sleep_ms(800)
    if not dot_on() then
      local k = touch.on(math.floor(w * 300 / 750), ry); sleep_ms(100); k:off(); sleep_ms(1000)
    end
    selected.row1Dot = dot_on()
    -- iOS ghi plist chậm (đo được ~6s) -> chờ tối đa ~24s để có bằng chứng UUID.
    local u0 = sel_uuid()
    for i = 1, 12 do
      local u = sel_uuid()
      if u and u ~= u0 then selected.uuid = u; break end
      selected.uuid = u
      sleep_ms(2000)
    end
    log("SR select row1Dot=" .. tostring(selected.row1Dot) .. " uuid=" .. tostring(selected.uuid))
  end
  return { before = before, after = after, cleared = cleared, beforeClear = cleared and beforeClear or nil, selected = selected }
end

---------------------------------------------------------- VietSpoof handler
local function handle_vietspoof(t)
  local base = t.payload.apiBase
  local function vget(path, to)
    local ok, c, h, b = pcall(function() return http.get(base .. path, to or 10) end)
    if ok then return c, b end
    return 0, nil
  end
  -- Daemon VietSpoof xử lý tuần tự: nếu đang bận (vd /checkproxy trước còn chờ proxy chết) -> thử lại.
  local c0, before
  local launched = false
  for i = 1, 6 do
    c0, before = vget("/", 8)
    if c0 == 200 then break end
    -- VietSpoof TS (TrollStore) không có daemon: API chỉ chạy khi app đang mở -> mở app rồi chờ.
    if not launched then
      for _, bid in ipairs(t.payload.bundleIds or { t.payload.bundleId }) do
        local okb, bp = pcall(app.bundle_path, bid)
        if okb and bp then pcall(app.run, bid); launched = true; log("VS mở app " .. bid .. " để bật API"); break end
      end
    end
    log("VS api chưa sẵn sàng (code " .. tostring(c0) .. "), thử lại " .. i)
    sleep_ms(2500)
  end
  if c0 ~= 200 then return nil, "APP_API_UNAVAILABLE", "API VietSpoof 127.0.0.1:8080 không phản hồi (code " .. tostring(c0) .. ")." end
  local c1 = vget("/setoptions" .. t.payload.setQuery, 10)
  if c1 ~= 200 then return nil, "APP_API_ERROR", "VietSpoof /setoptions trả code " .. tostring(c1) end
  local _, after = vget("/", 8)
  -- Đã kiểm chứng: proxy lỗi (chết / sai auth) thì /checkproxy của VietSpoof TREO, không trả lời
  -- kể cả sau 45s -> chờ timeout+15s, không có phản hồi = kiểm tra thất bại (server ghi rõ lý do).
  local _, check = vget("/checkproxy?timeout=" .. tostring(t.payload.checkTimeout or 15), (t.payload.checkTimeout or 15) + 15)
  log("VS task " .. t.taskId .. " set=" .. tostring(c1))
  return { before = before, after = after, check = check }
end

local HANDLERS = { shadowrocket = handle_shadowrocket, vietspoof = handle_vietspoof }

------------------------------------------------------------------ 1 vòng
local function run_once()
  local c, res = api("GET", "/api/device-proxy/task/pending")
  if c == 401 or c == 403 then log("AUTH FAIL code=" .. c); return "auth" end
  if c ~= 200 or not res or not res.ok then log("PENDING FAIL code=" .. tostring(c)); return "net" end
  local t = res.task
  if type(t) ~= "table" then return "idle" end -- null JSON = json.null (userdata), không phải nil

  -- Kiểm Task ID + dữ liệu
  if type(t.taskId) ~= "string" or not t.taskId:match("^[a-f0-9%-]+$") or #t.taskId < 16 then
    log("BAD taskId"); return "bad"
  end
  if done_has(t.taskId) then
    log("DUP task " .. t.taskId .. " (đã chạy) -> báo server")
    api("POST", "/api/device-proxy/task/result", { taskId = t.taskId, claim = t.claim, agentStatus = "error", errorCode = "DUPLICATE_TASK", error = "Agent đã thực thi Task ID này trước đó." })
    return "dup"
  end
  local p = t.proxy or {}
  local handler = HANDLERS[t.app or ""]
  local evidence, ecode, emsg
  if not handler then ecode, emsg = "UNKNOWN_APP", "App không hỗ trợ: " .. tostring(t.app)
  elseif type(p.host) ~= "string" or p.host == "" or tonumber(p.port) == nil or type(t.payload) ~= "table" then
    ecode, emsg = "BAD_PROXY", "Dữ liệu proxy không hợp lệ."
  else
    log("RUN task " .. t.taskId .. " app=" .. t.app .. " proxy=" .. tostring(p.protocol) .. "://" .. p.host .. ":" .. tostring(p.port) .. (p.username ~= "" and " (auth)" or ""))
    local ok, ev, c2, m2 = pcall(handler, t)
    if not ok then ecode, emsg = "AGENT_EXCEPTION", tostring(ev)
    elseif not ev then ecode, emsg = c2, m2
    else evidence = ev end
  end
  done_add(t.taskId)
  local body = { taskId = t.taskId, claim = t.claim, agentStatus = evidence and "done" or "error", errorCode = ecode, error = emsg, evidence = evidence, agentVersion = CFG.version }
  local rc, rr = api("POST", "/api/device-proxy/task/result", body)
  log("RESULT task " .. t.taskId .. " http=" .. tostring(rc) .. " server=" .. tostring(rr and rr.status))
  return "done"
end

----------------------------------------------------------------- main
log("START " .. CFG.version .. " mode=" .. CFG.mode .. " device=" .. CFG.deviceId)
if CFG.mode == "LOOP" then
  while true do
    local ok, r = pcall(run_once)
    if not ok then log("LOOP ERR " .. tostring(r)) end
    sleep_ms(CFG.poll * 1000)
  end
else
  -- ONESHOT: xử lý hết task đang chờ của máy này (tối đa 3) rồi thoát để trả slot script.
  for i = 1, 3 do
    local ok, r = pcall(run_once)
    if not ok then log("ERR " .. tostring(r)); break end
    if r ~= "done" and r ~= "dup" then break end
  end
  log("EXIT")
end
