function safe_require(name)
    local base = "/var/mobile/Media/1ferver/lua/scripts/"
    local lua_path = base .. name .. ".lua"
    local xxt_path = base .. name .. ".xxt"
    if file.exists(lua_path) then
        local ok, res = pcall(dofile, lua_path)
        if ok then
            sys.log("RUN LUA: " .. name)
            return res
        end
        sys.log("LUA ERROR: " .. name)
    end
    if file.exists(xxt_path) then
        local runners = {}
        if script and script.run then runners[#runners + 1] = script.run end
        if app and app.run then runners[#runners + 1] = app.run end
        for _, runner in ipairs(runners) do
            if pcall(runner, xxt_path) then return true end
        end
        return false
    end
    return false
end
local XOAINFO_BASE_URL = "http://192.168.4.251:3002"
local XOAINFO_API_KEY  = "0d2d5117798d9d15a32937d4fb70a77e24cbaff35b3be26bc9c9ef018090893c"
local UP_BOUNDARY = "----XXTouchXoaInfoBoundary7k2Qm9"

local q = safe_require("main_2")
if type(q) ~= "table" then
    sys.alert("main_2.lua loi/khong load duoc")
    os.exit()
end

local socket_http  = require("socket.http")
local ltn12 = require("ltn12")
socket_http.TIMEOUT = 20   -- CHONG TREO: server khong phan hoi thi request bo cuoc sau 20s (chay lau 24/7)

local colorgiong = q.colorgiong
local colorkhac = q.colorkhac
local randomString = q.randomString
local debug_log = q.debug_log
local Click = q.Click
local atrim = q.atrim
local wait_text = q.wait_text
local sleep = q.sleep
local string_trim = q.string_trim
local waitcolorText = q.waitcolorText
local findTextAndClick = q.findTextAndClick
local Check_findTextAndClick = q.Check_findTextAndClick
local DocFile = q.DocFile
local GhiFile_XongXoa = q.GhiFile_XongXoa
local splitString = q.splitString
local trim = q.trim
local close_all_app = q.close_all_app
local ip_local = q.ip_local
local vpn = q.vpn
local Send_LOCAL = q.Send_LOCAL
local wipe_xxte = q.wipe_xxte
local random_contacts = q.random_contacts
local  wipeFBClean = q.wipeFBClean
local Backup_RRS = q.Backup_RRS
local ResetData = q.ResetData
local Restore = q.Restore
local showtoast_view = q.showtoast_view
local keoxuong_random = q.keoxuong_random

--==================================================================
-- API THUE SO tokyosms.xyz
-- Auth: ?apikey=KEY tren query (hoac header Authorization: Bearer KEY)
--   POST /api/sms/get_number   -d "provider_id=..&project_id=.."   (thue so moi)
--   POST /api/sms/get_number   + "&mobile=08xxxx"                  (thue LAI so cu, 0 phi)
--   POST /api/sms/check_otp    -d "id=9999&apikey=KEY"             (doc tin nhan)
--   POST /api/release          -d "id=9999"                        (huy so + hoan tien)
-- LUU Y TLS: tokyosms chi chay HTTPS ma socket_http (dang dung o tren cho
-- server LAN 192.168.4.251) KHONG lam duoc TLS -> phai di 3 tang, cai nao co
-- tren may thi chay: http.* native (libcurl) -> ssl.https (luasec) -> curl shell.
--==================================================================
local SMS_BASE_URL = "https://tokyosms.xyz"
local SMS_API_KEY  = "tk_80b10751895f458c910381799cf01f77"    -- <<< DAN API KEY VAO DAY

local function LOG(s)
    if type(nLog) == "function" then nLog(tostring(s)) else sys.log(tostring(s)) end
end

local function urlencode(s)
    s = tostring(s or "")
    s = s:gsub("\n", "\r\n")
    s = s:gsub("([^%w%-%_%.%~])", function(c) return string.format("%%%02X", string.byte(c)) end)
    return s
end

-- http.get/http.post native XXTouch tra NHIEU gia tri, THU TU KHAC NHAU tuy ban:
-- (code, headers, body) / (code, body, headers) / (body, code)...
-- -> KHONG doan theo vi tri. Quet HET gia tri, chon chuoi la BODY that:
-- uu tien chuoi co '"success"' (tokyosms tra {"success":true,..}),
-- loai chuoi la HEADER dump (Content-Type / Server / Content-Length).
-- Quet het gia tri: lay ca BODY lan HTTP CODE (200/400/401...) de con biet duong debug.
local function sms_pick(...)
    local args = { ... }
    local body, fallback, code
    for i = 1, select("#", ...) do
        local v = args[i]
        if type(v) == "number" and v >= 100 and v < 600 then
            code = code or math.floor(v)
        elseif type(v) == "string" and v ~= "" then
            -- Loi cap he dieu hanh (NSURLErrorDomain/CFNetwork: mat ket noi,
            -- timeout giua chung...) KHONG phai body that tu server. Neu coi
            -- no la "raw" thi sms_request nghi da co phan hoi -> dung luon,
            -- khong roi xuong tang luasec/curl de thu lai qua duong khac.
            local is_os_error = v:find("NSURLErrorDomain", 1, true)
                              or v:find("kCFErrorDomainCFNetwork", 1, true)
                              or v:find("Error Domain=", 1, true)
            if not is_os_error then
                if (not body) and v:find('"success"', 1, true) then body = v end
                if v:find("Content-Type", 1, true)
                    or v:find("Server:", 1, true)
                    or v:find("Content-Length", 1, true) then
                    code = code or tonumber(v:match("HTTP/%d[%.%d]*%s+(%d%d%d)") or "")
                else
                    fallback = fallback or v
                end
            end
        end
    end
    return body or fallback, code
end

-- Goi 1 request len tokyosms qua 3 tang. method = "GET" | "POST".
-- body: chuoi form-urlencoded ("a=1&b=2") hoac nil.
-- Tra ve: raw(string|nil), data(table|nil - da json.decode), code(number|nil)
--
-- LUU Y 400: KHONG duoc goi lai request khi loi de "thu chu ky khac" -
-- /api/sms/get_number tinh tien moi lan goi -> goi 2 lan = thue 2 so.
-- Vi vay tham so duoc gui CA 2 duong: form body VA query string. Ban XXTouch
-- nao nuot mat body thi server van doc duoc tu query -> chi can 1 request.
local function sms_request(method, path, query, body)
    local url = SMS_BASE_URL .. path .. "?apikey=" .. urlencode(SMS_API_KEY)
    if query and query ~= "" then url = url .. "&" .. query end
    if method == "POST" and body and body ~= "" then url = url .. "&" .. body end

    LOG("[sms] -> " .. method .. " " .. path
        .. " | q=" .. tostring(query or "-") .. " | body=" .. tostring(body or "-"))

    local raw, code, via

    -- 1) http.* native cua XXTouch (libcurl -> co TLS).
    --    CHU KY XXTouch: http.get(url, timeout, headers)
    --                    http.post(url, timeout, headers, body)   <- timeout DUNG THU 2
    if type(http) == "table" then
        if method == "POST" and http.post then
            local ok, a, b, c, d = pcall(http.post, url, 20000,
                { ["Content-Type"] = "application/x-www-form-urlencoded" }, body or "")
            if ok then raw, code = sms_pick(a, b, c, d) via = "http.post" end
        elseif method == "GET" and http.get then
            local ok, a, b, c, d = pcall(http.get, url, 20000)
            if ok then raw, code = sms_pick(a, b, c, d) via = "http.get" end
        end
    end

    -- 2) luasec ssl.https (neu may co)
    if not raw then
        local ok, https = pcall(require, "ssl.https")
        if ok and type(https) == "table" and https.request then
            local resp = {}
            local req = { url = url, method = method, sink = ltn12.sink.table(resp) }
            if method == "POST" then
                body = body or ""
                req.headers = {
                    ["Content-Type"]   = "application/x-www-form-urlencoded",
                    ["Content-Length"] = tostring(#body),
                }
                req.source = ltn12.source.string(body)
            end
            local ok2, _, c = pcall(https.request, req)
            if ok2 then code = tonumber(c) or code end
            raw = table.concat(resp)
            if raw == "" then raw = nil else via = "luasec" end
        end
    end

    -- 3) curl shell (-m 20: CHONG TREO khi mang chap chon, chay 24/7)
    --    -w de curl in HTTP code o cuoi, cat ra roi tra body sach.
    if not raw then
        local cmd = 'curl -s -m 20 -w "\\nHTTPSTATUS:%{http_code}"'
        if method == "POST" then
            cmd = cmd .. ' -X POST -d "' .. (body or "") .. '"'
        end
        cmd = cmd .. ' "' .. url .. '"'
        local p = io.popen(cmd)
        if p then
            raw = p:read("*a")
            p:close()
            local c = raw and raw:match("HTTPSTATUS:(%d+)%s*$")
            if c then
                code = tonumber(c)
                raw  = raw:gsub("%s*HTTPSTATUS:%d+%s*$", "")
            end
            if raw == "" then raw = nil else via = "curl" end
        end
    end

    LOG("[sms] <- code=" .. tostring(code) .. " via=" .. tostring(via)
        .. " | " .. tostring(raw))

    local data
    if raw then
        local ok, json = pcall(require, "json")
        if ok and type(json) == "table" and json.decode then
            local ok2, d = pcall(json.decode, raw)
            if ok2 and type(d) == "table" then data = d end
        end
    end
    return raw, data, code
end

--==================================================================
-- THUE SO (POST /api/sms/get_number)
--   provider_id : so Server (vd Server 2 -> 2)
--   project_id  : MA APP o cot thu 3 (vd Bandai Namco -> 90048), KHONG dung so cot Goc
--   mobile      : (tuy chon) so cu muon thue LAI - 0 phi
-- Tra ve: id, phone_number, data(table|nil), raw
--   loi -> nil, nil, data, raw
--==================================================================
local function sms_get_number(provider_id, project_id, mobile)
    local body = "provider_id=" .. urlencode(provider_id)
              .. "&project_id="  .. urlencode(project_id)
    if mobile and tostring(mobile) ~= "" then
        body = body .. "&mobile=" .. urlencode(mobile)
    end
    local raw, data, code = sms_request("POST", "/api/sms/get_number", nil, body)
    local d = data and data.data
    if data and data.success and type(d) == "table" and d.phone_number then
        LOG("[sms] thue so OK id=" .. tostring(d.id) .. " | " .. tostring(d.phone_number)
            .. " | status=" .. tostring(d.status))
        return d.id, tostring(d.phone_number), d, raw
    end
    -- 400 = server tu choi tham so. Thuong do: project_id/provider_id sai,
    -- hoac 'mobile' cu da het han thue lai. In message cua server ra cho ro.
    LOG("[sms] thue so FAIL code=" .. tostring(code)
        .. " | msg=" .. tostring(data and (data.message or data.error) or "?")
        .. " | " .. tostring(raw))
    return nil, nil, d, raw
end

--==================================================================
-- DOC TIN NHAN (POST /api/sms/check_otp  -d "id=..&apikey=..")
-- status tra ve:
--   created / waiting : dang cho lay so hoac cho OTP
--   received          : DA CO MA -> lay sms_code + sms_text
--   timeout           : het han cho (he thong da tu hoan tien)
--   cancelled         : da chan/huy so hoac khong lay duoc so (da hoan tien)
-- Tra ve: status, sms_code, sms_text, data(table|nil), raw
--==================================================================
local function sms_check_otp(id)
    local raw, data = sms_request("POST", "/api/sms/check_otp", nil, "id=" .. urlencode(id))
    local d = data and data.data
    if type(d) == "table" then
        return tostring(d.status or ""), d.sms_code, d.sms_text, d, raw
    end
    LOG("[sms] check_otp FAIL id=" .. tostring(id) .. " | " .. tostring(raw))
    return nil, nil, nil, nil, raw
end

--==================================================================
-- CHO OTP: lap check_otp cho den khi 'received' hoac het gio.
--   timeout_sec  : tong thoi gian cho (mac dinh 180s)
--   interval_sec : nhip check (mac dinh 5s)
-- Dung SOM khi status = timeout / cancelled (khoi cho vo ich, da hoan tien).
-- Tra ve: sms_code, sms_text, status
--==================================================================
local function sms_wait_otp(id, timeout_sec, interval_sec)
    timeout_sec  = tonumber(timeout_sec)  or 180
    interval_sec = tonumber(interval_sec) or 5
    local waited, last = 0, nil
    while waited < timeout_sec do
        local status, code, text = sms_check_otp(id)
        last = status or last
        if status == "received" and code and tostring(code) ~= "" then
            LOG("[sms] NHAN OTP id=" .. tostring(id) .. " -> " .. tostring(code))
            return tostring(code), text, status
        end
        if status == "timeout" or status == "cancelled" then
            LOG("[sms] dung som id=" .. tostring(id) .. " status=" .. status)
            return nil, nil, status
        end
        LOG("[sms] cho OTP id=" .. tostring(id) .. " | " .. tostring(status)
            .. " | " .. waited .. "/" .. timeout_sec .. "s")
        sleep(interval_sec * 1000)
        waited = waited + interval_sec
    end
    LOG("[sms] HET GIO cho OTP id=" .. tostring(id))
    return nil, nil, last
end

--==================================================================
-- HUY SO (POST /api/release) - chan/huy so va hoan tien NGAY.
-- Tra ve: ok(boolean), raw
--==================================================================
local function sms_release(id)
    local raw, data = sms_request("POST", "/api/release", nil, "id=" .. urlencode(id))
    local ok = (data ~= nil and data.success == true)
    LOG("[sms] release id=" .. tostring(id) .. " -> " .. (ok and "OK" or "FAIL")
        .. " | " .. tostring(raw))
    return ok, raw
end

--==================================================================
-- TAO GMAIL AO = name(US) + ho(US) + so random
-- Khong dung Name/Ho kana o tren vi gmail chi nhan a-z 0-9 va dau cham.
-- Google bat local-part 6..30 ky tu -> tu chen/cat cho vua.
-- tao_gmail()                       -> random ca ten lan ho
-- tao_gmail("john", "smith")        -> chi random phan so
-- Tra ve: email(string), local_part(string)
--==================================================================
local US_FIRST = {
    "james","john","robert","michael","david","william","richard","joseph","thomas","charles",
    "mary","patricia","jennifer","linda","elizabeth","barbara","susan","jessica","sarah","karen",
    "daniel","matthew","anthony","mark","steven","andrew","kevin","brian","george","edward",
}
local US_LAST = {
    "smith","johnson","williams","brown","jones","garcia","miller","davis","wilson","anderson",
    "taylor","thomas","moore","jackson","martin","lee","clark","lewis","walker","hall",
    "allen","young","king","wright","hill","green","adams","baker","nelson","carter",
}

local function tao_gmail(name, ho, domain)
    domain = domain or "gmail.com"
    name = name or US_FIRST[math.random(#US_FIRST)]
    ho   = ho   or US_LAST[math.random(#US_LAST)]

    local base = (tostring(name) .. tostring(ho)):lower():gsub("[^%w]", "")
    if base == "" then base = randomString(8) end
    if #base > 22 then base = base:sub(1, 22) end

    local lp = base .. tostring(math.random(100, 9999))
    while #lp < 6 do lp = lp .. tostring(math.random(0, 9)) end
    if #lp > 30 then lp = lp:sub(1, 30) end
    return lp .. "@" .. domain, lp
end


---- MAU DUNG:
--local id, phone = sms_get_number(8, 90038)          -- Server 2, App Bandai Namco
----local id, phone = sms_get_number(8, 90038, "07094364560")   -- thue LAI so cu (0 phi)
---- if not id then sys.alert("Khong thue duoc so") os.exit() end
---- ... nhap 'phone' vao app roi bam gui OTP ...
--
--sys.input_text(phone) sleep(1000)
--touch.tap(529, 830) sleep(2000)
--touch.tap(184, 652) sleep(1000) -- click nhập OTP
--local code = sms_wait_otp(id, 180, 5)
----if not code then sms_release(id) end
--if code then
--    sys.input_text(code) sleep(1000)
--end


local Passwd = "Bao6789@"

touch.tap(121, 840) sleep(1000) -- Pass 1
sys.input_text(Passwd) sleep(1000)
touch.tap(136, 866) sleep(2000) -- NEXT NHẬP TIẾP

sys.input_text(Passwd) sleep(1000)
touch.tap(136, 866) sleep(2000) -- NEXT NHẬP TIẾP

local Name , Ho , Sei , CoThe = "おもら", "しんじ", "オモラ", "シンジ"
sys.input_text(Name) sleep(1000)
touch.tap(136, 866) sleep(1200) -- NEXT NHẬP TIẾP - 1
sys.input_text(Ho) sleep(1000)
touch.tap(136, 866) sleep(1200) -- NEXT NHẬP TIẾP - 2
sys.input_text(Sei) sleep(1000)
touch.tap(136, 866) sleep(1200) -- NEXT NHẬP TIẾP - 3
sys.input_text(CoThe) sleep(1000)
touch.tap(136, 866) sleep(1200) -- NEXT NHẬP TIẾP - 4

local NamSinh , Ngay , Thang = "2000","02","09"

sys.input_text(NamSinh) sleep(1000)
touch.tap(136, 866) sleep(1200) -- NEXT NHẬP TIẾP - NamSinh
sys.input_text(Ngay) sleep(1000)
touch.tap(136, 866) sleep(1200) -- NEXT NHẬP TIẾP - Ngay
sys.input_text(Thang) sleep(1000)
touch.tap(136, 866) sleep(1200) -- NEXT NHẬP TIẾP - Thang

local Gmail = tao_gmail()          -- vd: johnsmith4821@gmail.com
LOG("[gmail] " .. Gmail)

sys.input_text(Gmail) sleep(1000)
touch.tap(136, 866) sleep(800) -- NEXT NHẬP TIẾP - Gmail
touch.tap(136, 866) sleep(1000) -- NEXT NHẬP TIẾP - Mã bưu điện
sys.input_text("1940013") sleep(1400)
touch.tap(449, 766) sleep(2000)

sys.alert("Đã chạy xong bấm tay")