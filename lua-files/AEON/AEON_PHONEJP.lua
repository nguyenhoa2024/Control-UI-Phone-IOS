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

-- API THUE SO tokyosms.xyz (chi tiet o phan ham sms_* ben duoi)
local SMS_BASE_URL = "https://tokyosms.xyz"
local SMS_API_KEY  = "tk_80b10751895f458c910381799cf01f77"    -- <<< DAN API KEY VAO DAY

-- Thu muc chua cac script tren may. Truoc day day la mot phan cua khoi TU
-- CAP NHAT (tai code moi tu view.clonesnew.com). Khoi do da bo - xem ghi chu
-- o cho no tung nam, gan cuoi phan khai bao ham.
local SCRIPT_DIR = "/var/mobile/Media/1ferver/lua/scripts"
local BAMBOX = SCRIPT_DIR.."/4_BAMBOX.lua"

local q = safe_require("main_2")
if type(q) ~= "table" then
    sys.alert("main_2.lua loi/khong load duoc")
    os.exit()
end

local socket_http  = require("socket.http")
local ltn12 = require("ltn12")
socket_http.TIMEOUT = 20   -- CHONG TREO: server khong phan hoi thi request bo cuoc sau 20s (chay lau 24/7)

local colorgiong = q.colorgiong
local randomString = q.randomString
local debug_log = q.debug_log
local Click = q.Click
local atrim = q.atrim
local wait_text = q.wait_text
local sleep = q.sleep
local string_trim = q.string_trim
local waitcolorText = q.waitcolorText
local Check_findTextAndClick = q.Check_findTextAndClick
local findTextAndClick = q.findTextAndClick
local DocFile = q.DocFile
local GhiFile = q.GhiFile                      -- mode "a" - ghi noi tiep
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

local function LOG(s)
    if type(nLog) == "function" then nLog(tostring(s)) else sys.log(tostring(s)) end
end

local function urlencode(s)
    s = tostring(s or "")
    s = s:gsub("\n", "\r\n")
    s = s:gsub("([^%w%-%_%.%~])", function(c) return string.format("%%%02X", string.byte(c)) end)
    return s
end

local function click_text_jp(text, x1, y1, x2, y2)
    local ok, fullText, details = pcall(screen.ocr_text, x1, y1, x2, y2, "ja-JP")
    if not ok then
        LOG("[click_jp] ocr_text loi: " .. tostring(fullText))
        return false
    end
    LOG("[click_jp] fullText=" .. tostring(fullText))

    if type(details) == "table" then
        for _, item in ipairs(details) do
            local t = tostring(item.text or "")
            LOG("[click_jp] item: '" .. t .. "' tai (" .. tostring(item.x) .. "," .. tostring(item.y)
                .. ") conf=" .. tostring(item.confidence))
            if t ~= "" and t:find(text, 1, true) then
                local cx = (item.x or 0) + (item.w or 0) / 2
                local cy = (item.y or 0) + (item.h or 0) / 2
                touch.tap(math.floor(cx), math.floor(cy))
                LOG("[click_jp] '" .. text .. "' OK tai (" .. cx .. "," .. cy .. ")")
                return true
            end
        end
    end

    -- fullText co chua nhung khong tach duoc toa do item rieng -> tap giua vung
    if tostring(fullText or ""):find(text, 1, true) then
        local cx, cy = math.floor((x1 + x2) / 2), math.floor((y1 + y2) / 2)
        touch.tap(cx, cy)
        LOG("[click_jp] '" .. text .. "' co trong fullText, tap giua vung (" .. cx .. "," .. cy .. ")")
        return true
    end

    LOG("[click_jp] '" .. text .. "' KHONG THAY (vung " .. x1 .. "," .. y1 .. "," .. x2 .. "," .. y2 .. ")")
    return false
end

-- Giu dung bo header cua ban da chay ra so that. Cloudflare co tra
-- "Content-Encoding": "br" nhung libcurl trong XXTouch tu giai nen -> KHONG
-- can dung toi Accept-Encoding, them vao chi lam lech hanh vi dang tot.
local SMS_HEADERS = {
    ["Content-Type"] = "application/x-www-form-urlencoded",
}

-- THU TU TRA VE da do duoc tren may nay: (code, headers, body)
--   1:number=200
--   2:string={ "Content-Type" : "application/json", ... }   <- header dump
--   3:string={"code":200,"data":null,"message":"ok"}        <- body that
-- Van quet het thay vi lay cung args[3], phong ban XXTouch khac xep khac.
-- BAY: header dump cung la JSON, cung bat dau bang '{' y het body that ->
-- phai loai header dump TRUOC roi moi xet '{', khong la no chiem cho body.
local function sms_pick(...)
    local n = select("#", ...)
    local body, fallback, code
    for i = 1, n do
        local v = select(i, ...)
        if type(v) == "number" and v >= 100 and v < 600 then
            code = code or math.floor(v)
        elseif type(v) == "string" and v ~= "" then
            local s = v:match("^%s*(.-)%s*$")
            local is_header = s:find("Content-Type", 1, true)
                           or s:find("Content-Length", 1, true)
                           or s:find("Cache-Control", 1, true)
                           or s:find("Alt-Svc", 1, true)
                           or s:find("cf-ray", 1, true)
            -- Loi cap he dieu hanh (NSURLErrorDomain/CFNetwork: mat ket noi,
            -- timeout giua chung...) KHONG phai body that tu server. Neu coi
            -- no la "raw" thi sms_request nghi da co phan hoi -> dung luon,
            -- khong roi xuong tang luasec/curl de thu lai qua duong khac.
            local is_os_error = s:find("NSURLErrorDomain", 1, true)
                              or s:find("kCFErrorDomainCFNetwork", 1, true)
                              or s:find("Error Domain=", 1, true)
            if is_header then
                code = code or tonumber(s:match("HTTP/%d[%.%d]*%s+(%d%d%d)") or "")
            elseif not is_os_error then
                local c1 = s:sub(1, 1)
                if (not body) and (c1 == "{" or c1 == "[") then
                    body = s
                elseif not fallback then
                    fallback = s
                end
            end
        end
    end
    return body or fallback, code
end

-- In HET gia tri http.* tra ve (kieu + 160 ky tu dau) de biet chinh xac ban
-- XXTouch nay xep body o vi tri nao, khoi phai doan.
local function sms_dump(...)
    local n, out = select("#", ...), {}
    for i = 1, n do
        local v = select(i, ...)
        local t = type(v)
        local s
        if t == "table" then
            local k = {}
            for key in pairs(v) do k[#k + 1] = tostring(key) end
            s = "{" .. table.concat(k, ",") .. "}"
        else
            s = tostring(v):gsub("%s+", " "):sub(1, 160)
        end
        out[#out + 1] = i .. ":" .. t .. "=" .. s
    end
    return table.concat(out, "  ||  ")
end

-- tokyosms tra ENVELOPE: {"code":200,"data":{...},"message":"Lay so thanh cong"}
-- KHONG co field "success". Van chap ca kieu {"success":true} phong khi
-- endpoint khac tra kieu do.
local function sms_ok(data, http_code)
    if type(data) ~= "table" then return false end
    if data.success == true then return true end
    local c = tonumber(data.code)
    if c then return c >= 200 and c < 300 end
    return http_code == nil or (http_code >= 200 and http_code < 300)
end

-- May co curl khong? Do 1 lan roi nho (curl --version khong ton tien, khong goi API).
local _has_curl
local function has_curl()
    if _has_curl == nil then
        _has_curl = false
        -- BOC pcall: tren may nay io.popen la mot function that (type = function)
        -- nhung goi vao thi no nem "attempt to index a nil value" ngay trong long
        -- no. Khong boc thi loi do khong ai bat va CA SCRIPT chet - da lam hong
        -- luot chay dau tien dung o dong nay.
        local ok = pcall(function()
            local p = io.popen("curl --version 2>/dev/null")
            if p then
                local out = p:read("*a") or ""
                p:close()
                _has_curl = out:find("curl", 1, true) ~= nil
            end
        end)
        if not ok then _has_curl = false end
        LOG("[sms] curl tren may: " .. (_has_curl and "CO" or "KHONG"))
    end
    return _has_curl
end

-- Goi 1 request len tokyosms. method = "GET" | "POST".
-- body: chuoi form-urlencoded ("a=1&b=2") hoac nil.
-- Tra ve: raw(string|nil), data(table|nil - da json.decode), code(number|nil)
--
-- THU TU TANG: http.* native TRUOC (da chay ra so that tren may nay),
-- roi moi luasec -> curl. Body ve tu http.post doc duoc binh thuong, Cloudflare
-- co nen Brotli nhung libcurl trong XXTouch da tu giai nen.
--
-- no_retry = true CHI dat cho endpoint TINH TIEN (/api/sms/get_number):
-- server da tra loi (co HTTP code) ma doc body khong duoc thi dung luon, goi
-- lai la thue them 1 so nua. check_otp/release khong mat tien -> cu cho roi
-- xuong tang sau. Tham so van gui CA form body LAN query string de chi can
-- 1 request duy nhat la trung.
local function sms_request(method, path, query, body, no_retry)
    local url = SMS_BASE_URL .. path .. "?apikey=" .. urlencode(SMS_API_KEY)
    if query and query ~= "" then url = url .. "&" .. query end
    if method == "POST" and body and body ~= "" then url = url .. "&" .. body end

    LOG("[sms] -> " .. method .. " " .. path
        .. " | q=" .. tostring(query or "-") .. " | body=" .. tostring(body or "-"))

    local raw, code, via

    -- 1) http.* native cua XXTouch (libcurl -> co TLS).
    --    CHU KY XXTouch: http.get(url, timeout)
    --                    http.post(url, timeout, headers, body)   <- timeout DUNG THU 2
    if type(http) == "table" then
        if method == "POST" and http.post then
            local ok, a, b, c, d, e = pcall(http.post, url, 20000, SMS_HEADERS, body or "")
            if ok then
                LOG("[sms] http.post ret: " .. sms_dump(a, b, c, d, e))
                raw, code = sms_pick(a, b, c, d, e) via = "http.post"
            end
        elseif method == "GET" and http.get then
            -- CHI 2 THAM SO. Nhet them bang headers vao day tung lam request
            -- di ra khong con la GET -> server tra 405 Method Not Allowed.
            local ok, a, b, c, d, e = pcall(http.get, url, 20000)
            if ok then
                LOG("[sms] http.get ret: " .. sms_dump(a, b, c, d, e))
                raw, code = sms_pick(a, b, c, d, e) via = "http.get"
            end
        end
    end

    -- CHOT AN TOAN: endpoint tinh tien ma da ban di roi thi DUNG, khong thu tang khac.
    if no_retry and not raw and code then
        LOG("[sms] !! POST da toi server (http=" .. tostring(code)
            .. ") nhung khong doc duoc body. DUNG - goi lai la mat them tien.")
    else
        -- 2) luasec ssl.https (neu may co)
        if not raw then
            local ok, https = pcall(require, "ssl.https")
            if ok and type(https) == "table" and https.request then
                local resp = {}
                local req = {
                    url = url, method = method, sink = ltn12.sink.table(resp),
                    headers = { ["Accept"] = "application/json" },
                }
                if method == "POST" then
                    body = body or ""
                    req.headers["Content-Type"]   = "application/x-www-form-urlencoded"
                    req.headers["Content-Length"] = tostring(#body)
                    req.source = ltn12.source.string(body)
                end
                local ok2, _, c = pcall(https.request, req)
                if ok2 then code = tonumber(c) or code end
                raw = table.concat(resp)
                if raw == "" then raw = nil else via = "luasec" end
            end
        end

        -- 3) curl shell (-m 20: CHONG TREO khi mang chap chon, chay 24/7)
        if not raw and has_curl() then
            local cmd = 'curl -s -m 20 --compressed -w "\\nHTTPSTATUS:%{http_code}"'
            if method == "POST" then
                cmd = cmd .. ' -X POST -H "Content-Type: application/x-www-form-urlencoded"'
                          .. ' -d "' .. (body or "") .. '"'
            end
            cmd = cmd .. ' "' .. url .. '"'
            -- Boc pcall giong has_curl(): io.popen tren may nay nem loi ngay
            -- trong long no. Hien tai has_curl() luon tra false nen khong voi
            -- toi day duoc, nhung de tran thi mot ngay nao do no chay vao va
            -- giet ca script GIUA luc dang thue so - luc do vua mat tien vua
            -- khong biet tai sao.
            local ok_curl = pcall(function()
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
            end)
            if not ok_curl then
                LOG("[sms] curl shell nem loi -> bo qua tang nay")
                raw = nil
            end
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
--
-- Response that (da xac nhan tren may):
-- {"code":200,"message":"Lay so thanh cong","data":{
--    "local_order_id":51153, "phone_number":"07084218749",
--    "project_id":90038, "service_name":"Aeon",
--    "cost_points":2, "is_charged":1, "created_at":"..."}}
-- -> ID de check_otp/release la 'local_order_id' (KHONG phai 'id').
--
-- Tra ve: id, phone_number, data(table|nil), raw
--   loi -> nil, nil, data, raw
--==================================================================
local function sms_get_number(provider_id, project_id, mobile)
    local body = "provider_id=" .. urlencode(provider_id)
              .. "&project_id="  .. urlencode(project_id)
    if mobile and tostring(mobile) ~= "" then
        body = body .. "&mobile=" .. urlencode(mobile)
    end
    -- no_retry = true: day la endpoint TRU TIEN, cam goi lai.
    local raw, data, http_code = sms_request("POST", "/api/sms/get_number", nil, body, true)
    local d = data and data.data
    if sms_ok(data, http_code) and type(d) == "table" and d.phone_number then
        local oid = d.local_order_id or d.id or d.order_id
        LOG("[sms] thue so OK id=" .. tostring(oid) .. " | " .. tostring(d.phone_number)
            .. " | " .. tostring(d.service_name)
            .. " | tru " .. tostring(d.cost_points) .. " diem")
        return oid, tostring(d.phone_number), d, raw
    end
    -- 400 = server tu choi tham so. Thuong do: project_id/provider_id sai,
    -- hoac 'mobile' cu da het han thue lai. In message cua server ra cho ro.
    LOG("[sms] thue so FAIL http=" .. tostring(http_code)
        .. " code=" .. tostring(data and data.code)
        .. " | msg=" .. tostring(data and (data.message or data.error) or "?")
        .. " | " .. tostring(raw))
    return nil, nil, d, raw
end

-- Loc gia tri OTP doc tu JSON. CHI nhan string/number.
-- Ly do: "sms_code": null tuy thu vien json co the ra userdata sentinel chu
-- khong phai nil -> 'if otp' van dung va script se go "userdata: 0x..." vao o OTP.
local function otp_clean(v)
    if type(v) == "number" then return tostring(math.floor(v)) end
    if type(v) ~= "string" then return nil end
    local s = v:match("^%s*(.-)%s*$")
    if s == "" then return nil end
    return s
end

--==================================================================
-- DOC TIN NHAN (POST /api/sms/check_otp  -d "id=..&apikey=..")
-- status tra ve:
--   created / waiting : dang cho lay so hoac cho OTP
--   received          : DA CO MA -> lay sms_code + sms_text
--   timeout           : het han cho (he thong da tu hoan tien)
--   cancelled         : da chan/huy so hoac khong lay duoc so (da hoan tien)
-- id o day = 'local_order_id' tra ve tu sms_get_number.
--
-- PHAI DUNG POST (khong tinh tien -> goi lai thoai mai):
--   curl -X POST "https://tokyosms.xyz/api/sms/check_otp" -d "id=9999&apikey=KEY"
--
-- Tra ve: status, sms_code, sms_text, data(table|nil), raw
--==================================================================
local function sms_check_otp(id)
    local raw, data, http_code = sms_request("POST", "/api/sms/check_otp", nil, "id=" .. urlencode(id))
    local d = data and data.data
    if type(d) == "table" then
        -- Ten field da xac nhan theo tai lieu: data.status / data.sms_code / data.sms_text.
        -- KHONG doc d.code lam OTP: o envelope tokyosms 'code' la 200/400.
        return tostring(d.status or ""), otp_clean(d.sms_code), d.sms_text, d, raw
    end
    -- data = null: id sai hoac apikey sai.
    LOG("[sms] check_otp KHONG CO DATA id=" .. tostring(id)
        .. " http=" .. tostring(http_code)
        .. " | msg=" .. tostring(data and data.message)
        .. " | " .. tostring(raw))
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
        local status, otp, text = sms_check_otp(id)
        last = status or last
        -- Co ma la lay luon. Theo tai lieu thi sms_code chi co khi status ==
        -- "received", nen khong can bat buoc check them status o day.
        if otp then
            LOG("[sms] NHAN OTP id=" .. tostring(id) .. " -> " .. tostring(otp)
                .. " (status=" .. tostring(status) .. ")")
            return tostring(otp), text, status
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
    local raw, data, http_code = sms_request("POST", "/api/release", nil, "id=" .. urlencode(id))
    local ok = sms_ok(data, http_code)
    LOG("[sms] release id=" .. tostring(id) .. " -> " .. (ok and "OK" or "FAIL")
        .. " | " .. tostring(raw))
    return ok, raw
end

--==================================================================
-- HO/TEN TIENG NHAT (hiragana + katakana ghep cap) de dien form dang ky.
-- Moi phan tu la { hiragana, katakana } CUNG 1 tu - dung random 1 cap thay vi
-- hardcode 1 ten co dinh nhu truoc (moi tai khoan tao ra deu trung ten =
-- de bi AEON danh dau bat thuong).
--==================================================================
local JP_HO = {
    { "さとう", "サトウ" }, { "すずき", "スズキ" }, { "たかはし", "タカハシ" },
    { "たなか", "タナカ" }, { "いとう", "イトウ" }, { "わたなべ", "ワタナベ" },
    { "やまもと", "ヤマモト" }, { "なかむら", "ナカムラ" }, { "こばやし", "コバヤシ" },
    { "かとう", "カトウ" }, { "よしだ", "ヨシダ" }, { "やまだ", "ヤマダ" },
    { "ささき", "ササキ" }, { "やまぐち", "ヤマグチ" }, { "まつもと", "マツモト" },
    { "いのうえ", "イノウエ" }, { "きむら", "キムラ" }, { "はやし", "ハヤシ" },
    { "さいとう", "サイトウ" }, { "しみず", "シミズ" },
    { "やまざき", "ヤマザキ" }, { "もり", "モリ" }, { "あべ", "アベ" },
    { "いけだ", "イケダ" }, { "はしもと", "ハシモト" }, { "やました", "ヤマシタ" },
    { "いしかわ", "イシカワ" }, { "なかじま", "ナカジマ" }, { "まえだ", "マエダ" },
    { "ふじた", "フジタ" }, { "ごとう", "ゴトウ" }, { "おかだ", "オカダ" },
    { "はせがわ", "ハセガワ" }, { "むらかみ", "ムラカミ" }, { "こんどう", "コンドウ" },
    { "いしい", "イシイ" }, { "さかもと", "サカモト" }, { "えんどう", "エンドウ" },
    { "あおき", "アオキ" }, { "ふじい", "フジイ" }, { "にしむら", "ニシムラ" },
    { "ふくだ", "フクダ" }, { "おおた", "オオタ" }, { "みうら", "ミウラ" },
    { "おかもと", "オカモト" }, { "まつだ", "マツダ" }, { "なかがわ", "ナカガワ" },
    { "なかの", "ナカノ" }, { "はらだ", "ハラダ" }, { "おがわ", "オガワ" },
    { "ふじわら", "フジワラ" }, { "おかざき", "オカザキ" }, { "いしだ", "イシダ" },
    { "うえだ", "ウエダ" }, { "もりた", "モリタ" }, { "はら", "ハラ" },
    { "しばた", "シバタ" }, { "さかい", "サカイ" }, { "くどう", "クドウ" },
    { "よこやま", "ヨコヤマ" }, { "みやざき", "ミヤザキ" }, { "みやもと", "ミヤモト" },
    { "うちだ", "ウチダ" }, { "たかぎ", "タカギ" }, { "あんどう", "アンドウ" },
    { "しまだ", "シマダ" }, { "たにぐち", "タニグチ" }, { "おおの", "オオノ" },
    { "たかだ", "タカダ" }, { "まるやま", "マルヤマ" }, { "いまい", "イマイ" },
    { "こじま", "コジマ" }, { "ひらの", "ヒラノ" }, { "たむら", "タムラ" },
    { "たけうち", "タケウチ" }, { "かねこ", "カネコ" }, { "わだ", "ワダ" },
    { "なかやま", "ナカヤマ" }, { "いしばし", "イシバシ" }, { "こいけ", "コイケ" },
    { "なかい", "ナカイ" }, { "おおいし", "オオイシ" }, { "すがわら", "スガワラ" },
    { "くぼ", "クボ" }, { "あらい", "アライ" }, { "ふじもと", "フジモト" },
    { "のぐち", "ノグチ" }, { "にしだ", "ニシダ" }, { "はしぐち", "ハシグチ" },
    { "すぎやま", "スギヤマ" }, { "おおにし", "オオニシ" }, { "きくち", "キクチ" },
    { "いちかわ", "イチカワ" }, { "くまがい", "クマガイ" }, { "おの", "オノ" },
    { "あさの", "アサノ" }, { "わたべ", "ワタベ" }, { "かたやま", "カタヤマ" },
    { "ほんだ", "ホンダ" }, { "くろだ", "クロダ" }, { "せきね", "セキネ" },
    { "つちや", "ツチヤ" }, { "おおつか", "オオツカ" }, { "さくらい", "サクライ" },
    { "えぐち", "エグチ" }, { "もりもと", "モリモト" }, { "むらた", "ムラタ" },
    { "せきぐち", "セキグチ" }, { "にしやま", "ニシヤマ" }, { "くさの", "クサノ" },
    { "ふくい", "フクイ" }, { "はまだ", "ハマダ" }, { "こもり", "コモリ" },
    { "かたおか", "カタオカ" }, { "きたむら", "キタムラ" }, { "やなぎだ", "ヤナギダ" },
    { "いわさき", "イワサキ" }, { "いいだ", "イイダ" }, { "ふるかわ", "フルカワ" },
    { "くりはら", "クリハラ" }, { "さかぐち", "サカグチ" }, { "やの", "ヤノ" },
    { "ながい", "ナガイ" }, { "すどう", "スドウ" }, { "いまむら", "イマムラ" },
    { "もりしま", "モリシマ" }, { "おくむら", "オクムラ" }, { "かんだ", "カンダ" },
    { "ひらた", "ヒラタ" }, { "はんだ", "ハンダ" },
}
local JP_TEN = {
    { "しんじ", "シンジ" }, { "たろう", "タロウ" }, { "けんじ", "ケンジ" },
    { "ひろし", "ヒロシ" }, { "まさる", "マサル" }, { "あきら", "アキラ" },
    { "つよし", "ツヨシ" }, { "けんた", "ケンタ" }, { "だいすけ", "ダイスケ" },
    { "ゆうじ", "ユウジ" }, { "さくら", "サクラ" }, { "ゆき", "ユキ" },
    { "あい", "アイ" }, { "まい", "マイ" }, { "えみ", "エミ" },
    { "ゆみ", "ユミ" }, { "なつみ", "ナツミ" }, { "かおり", "カオリ" },
    { "あゆみ", "アユミ" }, { "みか", "ミカ" },
    { "かずや", "カズヤ" }, { "たかし", "タカシ" }, { "まもる", "マモル" },
    { "のぶお", "ノブオ" }, { "しょうた", "ショウタ" }, { "りょう", "リョウ" },
    { "ゆうた", "ユウタ" }, { "かずき", "カズキ" }, { "しゅん", "シュン" },
    { "たくや", "タクヤ" }, { "まさひろ", "マサヒロ" }, { "のりお", "ノリオ" },
    { "こうじ", "コウジ" }, { "たかゆき", "タカユキ" }, { "ゆういち", "ユウイチ" },
    { "はるか", "ハルカ" }, { "あすか", "アスカ" }, { "まゆみ", "マユミ" },
    { "のぞみ", "ノゾミ" }, { "ちひろ", "チヒロ" }, { "あかり", "アカリ" },
    { "ゆかり", "ユカリ" }, { "みほ", "ミホ" }, { "さおり", "サオリ" },
    { "くみこ", "クミコ" }, { "まなみ", "マナミ" }, { "ゆうこ", "ユウコ" },
    { "あきこ", "アキコ" }, { "まさこ", "マサコ" }, { "のりこ", "ノリコ" },
    { "ゆうと", "ユウト" }, { "はると", "ハルト" }, { "そうた", "ソウタ" },
    { "れん", "レン" }, { "だいち", "ダイチ" }, { "まさき", "マサキ" },
    { "とおる", "トオル" }, { "つばさ", "ツバサ" }, { "けいた", "ケイタ" },
    { "しょうご", "ショウゴ" }, { "なおき", "ナオキ" }, { "ひろき", "ヒロキ" },
    { "かいと", "カイト" }, { "ゆうすけ", "ユウスケ" }, { "たいち", "タイチ" },
    { "みつる", "ミツル" }, { "やすし", "ヤスシ" }, { "のぶゆき", "ノブユキ" },
    { "しげる", "シゲル" }, { "いさむ", "イサム" }, { "ひとし", "ヒトシ" },
    { "すすむ", "ススム" }, { "まこと", "マコト" }, { "たけし", "タケシ" },
    { "おさむ", "オサム" }, { "やすお", "ヤスオ" }, { "かつや", "カツヤ" },
    { "みのる", "ミノル" }, { "ひなた", "ヒナタ" }, { "ゆあ", "ユア" },
    { "めい", "メイ" }, { "りん", "リン" }, { "つむぎ", "ツムギ" },
    { "みお", "ミオ" }, { "あおい", "アオイ" }, { "ひまり", "ヒマリ" },
    { "いちか", "イチカ" }, { "ここね", "ココネ" }, { "のあ", "ノア" },
    { "すみれ", "スミレ" }, { "かえで", "カエデ" }, { "ゆずき", "ユズキ" },
    { "さな", "サナ" }, { "みゆ", "ミユ" }, { "えれな", "エレナ" },
    { "りお", "リオ" }, { "のどか", "ノドカ" }, { "ももこ", "モモコ" },
    { "けいこ", "ケイコ" }, { "ようこ", "ヨウコ" }, { "みちこ", "ミチコ" },
    { "ひろこ", "ヒロコ" }, { "としこ", "トシコ" }, { "かずこ", "カズコ" },
    { "ふみこ", "フミコ" }, { "えつこ", "エツコ" }, { "みどり", "ミドリ" },
    { "かなえ", "カナエ" }, { "ちなつ", "チナツ" }, { "ゆずは", "ユズハ" },
    { "りな", "リナ" }, { "あみ", "アミ" }, { "なな", "ナナ" },
}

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
function keoxuong()
    for _ = 1, 3 do
        keoxuong_random(1) -- Kéo xuống xác nhận thông tin
    end
end

--==================================================================
-- TU CAP NHAT CODE TU SERVER (view.clonesnew.com, folder AEON)
-- Chay 1 lan luc khoi dong. Server co ban moi hon (main_2.lua hoac chinh file
-- nay) thi tai ve ghi de len may, roi dofile lai CHINH FILE NAY tu dau +
-- os.exit() de nap ban moi sach se - giong cach 1_BAM_BOX.lua tu cap nhat.
--
-- Header X-API-Key la BAT BUOC (server tra 401, KHONG nhan qua query string -
-- da thu ca ?apikey= lan ?X-API-Key=) nhung http.get NATIVE cua XXTouch tren
-- may nay CHI 2 THAM SO (xem canh bao o sms_request ben tren: nhet headers vao
-- lam request khong con la GET -> 405). Vi vay CHI dung luasec/curl cho nhanh
-- cap nhat nay, bo qua han tang http.* native.
--==================================================================

--==================================================================
-- TU CAP NHAT: TAI 4 FILE TU SERVER VE MAY
--
-- Ban cu da bi bo vi no chet: update_http_get thu luasec, that bai, roi roi
-- xuong has_curl() -> io.popen. Tren may nay io.popen CO TON TAI (type =
-- function) nhung goi vao la nem "attempt to index a nil value" ngay trong
-- long no, khong ai bat, va CA SCRIPT chet o dong dau tien - chua kip thue so,
-- chua kip mo app.
--
-- Ban nay khong dung luasec, khong dung curl, khong dung io.popen. Chi dung
-- http.get NATIVE, nho mot chi tiet trong tai lieu server: co the gan
-- "?token=KEY" tren duong dan THAY CHO header X-API-Key. Dieu do quan trong,
-- vi http.get tren may chi nhan 2 tham so (url, timeout) - nhet header vao lam
-- request khong con la GET va server tra 405.
--
-- Da kiem chung: /api/lua/version?token=... tra {"ok":true,"version":83},
-- va bo token thi tra {"ok":false,"error":"...thieu API Key hop le"}.
--==================================================================
local UPDATE_BASE  = "https://view.clonesnew.com"
local UPDATE_TOKEN = "ck_bb12dcf85541f755c6939cce11c81ab8831bbf1a40a83a81"
local UPDATE_DIR   = "AEON"
local UPDATE_SELF  = "AEON_PHONEJP.lua"
local UPDATE_FILES = { "main_2.lua", "captcha_solver.lua", "reset_aeon.lua", "4_BAMBOX.lua",
                       UPDATE_SELF }
local UPDATE_TIMEOUT = 15000   -- ms cho moi file

--- GET tra ve than phan hoi, hoac nil neu hong. Boc pcall vi tren may nay
--- http.* co the nem loi thay vi tra ve ma loi.
local function tai_ve(duong_dan)
    local url = UPDATE_BASE .. duong_dan
    url = url .. (duong_dan:find("?", 1, true) and "&" or "?")
             .. "token=" .. UPDATE_TOKEN
    local ok, a, b, c = pcall(http.get, url, UPDATE_TIMEOUT)
    if not ok then
        LOG("[update] goi hong: " .. tostring(a):sub(1, 80))
        return nil
    end
    -- Log THO ca 3 gia tri tra ve (kieu + do dai + 160 ky tu dau, giong
    -- sms_dump) MOI LAN goi, ke ca khi thanh cong. Truoc day chi im lang khi
    -- "tai hong" - khong biet la http.get nem loi (da bat o tren), tra ve
    -- rong/ngan (server tra loi ngan, vd 429/401/Cloudflare challenge), hay
    -- gia tri du dai nhung sai dinh dang. Co dong nay thi lan sau hong la biet
    -- ngay ly do, khong phai doan.
    LOG("[update] http.get " .. duong_dan .. " ret: " .. sms_dump(a, b, c))
    -- Thu tu tra ve khac nhau theo ban XXTouch, nen quet het va lay chuoi dai
    -- nhat. KHONG loc theo noi dung chua "Content-Type"/"Content-Length" nua -
    -- chinh source code cua may file .lua tai ve (main_2.lua, self...) cung
    -- chua may chu do (vi chung tu set header khi goi HTTP), nen loc kieu do
    -- tung loai nham ca than phan hoi that. Header dump thuc su bao gio cung
    -- ngan hon nhieu so voi bat ky file .lua nao o day, nen chi can lay chuoi
    -- dai nhat la du - da co load() kiem cu phap ben duoi lam luoi an toan.
    local than
    for _, v in ipairs({ a, b, c }) do
        if type(v) == "string" and v ~= "" and (not than or #v > #than) then
            than = v
        end
    end
    return than
end

local function tu_cap_nhat()
    -- TAI TUNG FILE TRONG UPDATE_FILES MOI LUOT, khong so version nua.
    --
    -- Truoc day chi tai khi so version tren server khac so ghi trong
    -- .aeon_lua.ver. Bo cach do vi so version tren server la TOAN CUC: no tang
    -- khi BAT KY file nao duoc upload, ke ca file cua du an khac trong cung
    -- kho (REG FB.lua, Xuat_cookie_EAAG.lua...). Nen no khong noi len duoc
    -- rieng cac file nay co doi hay khong - vua bao tai thua, vua khong dam
    -- bao la du.
    --
    -- Tai het la khoang 190KB moi lan. Doi lai la may LUON chay dung code tren
    -- server, khong phu thuoc mot con so co the sai.
    --
    -- File nao tai loi (mang chap chon) hoac tai ve hong cu phap thi BO QUA
    -- RIENG file do, giu ban dang co tren may, khong dung ca luot vi mot file
    -- xui. Cac file con lai van tai/ghi binh thuong - khong cho ca 5 file phai
    -- "cung lua" voi nhau.
    local moi = {}
    for _, ten in ipairs(UPDATE_FILES) do
        local noi_dung
        for lan = 1, 3 do
            noi_dung = tai_ve("/api/lua/download?path=" .. UPDATE_DIR .. "%2F" .. ten)
            if noi_dung and #noi_dung > 100 then break end
            noi_dung = nil
            sleep(lan * 800)
        end
        if not noi_dung then
            LOG("[update] tai hong: " .. ten .. " -> giu nguyen ban tren may, bo qua file nay")
        -- Bien dich thu TRUOC khi ghi de. Ghi de bang mot file hong cu phap la
        -- lan sau khong khoi dong duoc nua, va luc do khong con duong lui.
        elseif not load(noi_dung, "@" .. ten) then
            LOG("[update] " .. ten .. " tai ve hong cu phap -> giu ban cu, bo qua file nay")
        else
            moi[ten] = noi_dung
        end
    end

    -- Chi ghi nhung file da tai VA bien dich duoc. File nao loi o tren thi
    -- khong co trong `moi`, nen vong duoi tu dong giu nguyen ban cu cho no.
    local doi = 0
    for ten, noi_dung in pairs(moi) do
        local duong = SCRIPT_DIR .. "/" .. ten
        local cu = file.exists(duong) and file.reads(duong) or nil
        if cu ~= noi_dung then
            file.writes(duong, noi_dung)
            doi = doi + 1
            LOG("[update] cap nhat " .. ten .. " (" .. #noi_dung .. " bytes)")
        end
    end

    if doi == 0 then
        LOG("[update] khong file nao doi -> chay tiep")
        return false
    end
    LOG("[update] " .. doi .. " file da doi -> nap lai script")
    return true
end

-- _G.__AEON_DA_CAP_NHAT song sot qua dofile (khac local, bi reset). Dat co
-- TRUOC khi goi tu_cap_nhat() lan dau: neu no doi va dofile lai chinh minh,
-- luot chay thu 2 (tu dofile) se thay co da bat va BO QUA han viec tai lai ca
-- 5 file lan nua. Khong co co nay thi moi lan co doi la ban ghi lai dong 10
-- request HTTPS lien tiep trong vong vai giay (5 luc dau + 5 do dofile goi
-- lai) - da bat gap thuc te server/mang nghen dung luc do va lam vai file
-- "tai hong" oan, dung ban ghi lai the ban vua moi tai thanh cong xong.
if not _G.__AEON_DA_CAP_NHAT then
    _G.__AEON_DA_CAP_NHAT = true
    if tu_cap_nhat() then
        LOG("[update] nap lai script voi code moi")
        dofile(SCRIPT_DIR .. "/" .. UPDATE_SELF)
        os.exit()
    end
end

-- tu_cap_nhat() vua tai xong ~190KB chuoi tam (noi dung 5 file) roi bo di -
-- don ngay thay vi doi GC tu quyet dinh, vi may nay RAM von da can (uptime
-- dai + RAM trong con it, xem SSH kiem tra truoc do).
collectgarbage("collect")

local bundel_aeon = "jp.aeonretail.aeon-kidsrepublic"
app.close(bundel_aeon) sleep(2000)

--==================================================================
-- XOA DU LIEU APP - dung mot lan o day, khi app da dong va truoc khi mo lai.
--
-- Cookie cua reCAPTCHA nam trong container cua app, va dong roi mo lai KHONG
-- dong toi chung. Chay ca ngay thi Google van nhin thay dung mot client mang
-- theo lich su cua tat ca cac lan truoc, va cham diem ngay cang nang. Mo lai
-- voi cookie sach thi no danh gia lai tu dau.
--
-- Endpoint la cua chinh XXTouch tren may (cong 46952). Thu tu tham so la
-- (url, timeout, HEADERS, BODY) - dung nhu sms_request goi o tren. Dao body
-- len truoc headers VAN tra HTTP 200 nen nhin qua tuong chay, nhung than phan
-- hoi la {"message":"Argument error","code":8} va khong xoa gi ca. Vi vay phai
-- doc than phan hoi, dung tin ma HTTP.
--
-- KHONG BAO GIO goi cai nay trong luc dang giai captcha: no cuon phang ca
-- phien dang do.
--==================================================================
do
    local ok, code, headers, body = pcall(
        http.post, "http://127.0.0.1:46952/clear_app_data", 5000,
        { ["Content-Type"] = "application/json" },
        '{"bid":"' .. bundel_aeon .. '"}')
    local reply = tostring(body or headers or code)
    local cleared = ok and reply:find('"code":0', 1, true) ~= nil
    LOG("[clear] xoa du lieu app: " .. (cleared and "DA XOA" or "THAT BAI")
        .. " | " .. reply:sub(1, 60))
end
sleep(1500)

function ExpressVPN()
    app.close("com.expressvpn.iosvpn") sleep(3000)
    app.run("com.expressvpn.iosvpn") sleep(4000)
    waitcolorText(373, 527, 0x0f866c,374, 548, 0x7e0f53 , 21, 1, "open ExpressVPN") sleep(1000)
    if findTextAndClick("Change",543, 766, 690, 890) then
        sleep(2000)
        waitcolorText(421, 290, 0xe9e8e4, 21, 1, "All localtions") sleep(1000)
        if findTextAndClick("All",424, 245, 653, 360) then
            sleep(2000)
            waitcolorText(67, 746, 0xd30000 ,67, 828, 0xd30000, 21, 1, "Japan") sleep(1000)
            if findTextAndClick("japan",112, 681, 292, 941) then
                sleep(2000)
            end
            if findTextAndClick("Connect",416, 749, 607, 824) then
                sleep(2000)
            end
            waitcolorText(375, 537, 0x0f866c, 31, 1, "Open VPN OK") sleep(5000)
            app.close("com.expressvpn.iosvpn") sleep(3000)
        end
    end
end

ExpressVPN()

-- Sau khi xoa du lieu, app phai dung lai tu dau nen khoi dong lau hon binh
-- thuong. 4s cua ban cu bat gap man hinh splash -> moc mau dau tien khong bao
-- gio thay va ca quy trinh dung im.
app.run(bundel_aeon) sleep(12000)

waitcolorText(608, 607, 0xd14007 ,121, 1, "Open Aeon") sleep(2000)

if colorgiong({608, 607, 0xd14007}) or colorgiong({563, 613, 0xd14007}) then
    for lan = 1, 2 do
        touch.tap(608, 607) sleep(2000)
        waitcolorText(556, 623, 0xe7f6cc, 121, 1, "Kéo xuống lần " .. lan)
        if colorgiong({556, 623, 0xe7f6cc}) then break end
        if lan == 2 then sys.alert("Lỗi proxy...") os.exit() end
    end

    sleep(2000)
    keoxuong()
    sleep(2000)
    touch.tap(98, 676) -- Tích chọn
    sleep(2000)
    touch.tap(368, 789)
    sleep(4000)
    waitcolorText(540, 604, 0xe7f7cc, 121, 1, "GET PHONE") 
    sleep(3000)
end

-- MAU DUNG:
touch.tap(126, 819) sleep(2000) -- Click nhập Phone

--==================================================================
-- THUE SO - LAP CHO DEN KHI RA SO.
--
-- Truoc day thue hong mot lan la alert roi os.exit(), nen ca luot chay dung
-- han chi vi ben tokyosms het so tam thoi hoac mang chap chon mot nhip. Chay
-- 24/7 thi kieu do dung suot ma khong ai biet.
--
-- Nghi giua cac lan thu tang dan roi dung o SMS_CHO_TOI_DA, de vua khong dap
-- lien tuc vao API vua khong phai cho qua lau khi no hoi lai.
--
-- LUU Y ve tien: /api/sms/get_number la endpoint TRU DIEM. Ham sms_get_number
-- da co no_retry de khong tu thu lai khi server DA nhan request ma minh doc
-- khong duoc body (goi lai luc do la thue them mot so nua). Nhung vong lap o
-- day thi thu lai TU DAU - neu roi vao dung truong hop hiem do thi co the mat
-- diem ma khong dung so. Doi lai la khong con chuyen dung ca luot chay vi mot
-- lan hong. Log [sms] ghi day du de doi soat khi can.
--==================================================================
local SMS_CHO_DAU     = 5000    -- ms, nghi sau lan hong dau
local SMS_CHO_TOI_DA  = 30000   -- ms, tran nghi
local SMS_TANG        = 5000    -- ms, moi lan hong thi nghi them bay nhieu

local id, phone
local lan_thu, cho = 0, SMS_CHO_DAU
while true do
    lan_thu = lan_thu + 1
    id, phone = sms_get_number(8, 90038)   -- Server 8, App Aeon
    --id, phone = sms_get_number(8, 90038, "07094364560")  -- thue LAI so cu (0 phi)
    if id and phone then
        -- Mua xong KHONG break ngay: doi 5s roi check_otp 1 lan de chac chan so
        -- khong bi huy/het han NGAY LAP TUC (server tra timeout/cancelled nghia
        -- la da tu hoan tien) - gap truong hop do thi coi nhu chua ra so, thue so khac.
        sleep(5000)
        local status = sms_check_otp(id)
        if status == "timeout" or status == "cancelled" then
            LOG("[sms] so " .. tostring(phone) .. " loi ngay sau khi mua (status="
                .. tostring(status) .. ") -> thue so khac")
            id, phone = nil, nil
        else
            LOG("[sms] ra so o lan thu " .. lan_thu .. ": " .. tostring(phone))
            break
        end
    end
    LOG("[sms] lan thu " .. lan_thu .. " chua ra so -> nghi "
        .. math.floor(cho / 1000) .. "s roi thu lai")
    sleep(cho)
    if cho < SMS_CHO_TOI_DA then
        cho = math.min(cho + SMS_TANG, SMS_CHO_TOI_DA)
    end
end

sys.input_text(phone) sleep(5000)

local NamSinh , Ngay , Thang = "2000","02","09"
local dong = phone .. "_" .. NamSinh .. "/" .. Ngay .. "/" .. Thang .. "_"
GhiFile_XongXoa(dong, "data_aeon.txt")

if click_text_jp("送信",474, 295, 641, 637) then
    sleep(2000)
end
--touch.tap(537, 444)

--==================================================================
-- CO KHI KHONG HIEN CAPTCHA CHUT NAO - bam 送信 xong la ra thang man OTP.
--
-- Truong hop do PHAI kiem tra TRUOC khi goi bo giai. Goi vao luc do thi no
-- ngoi cho captcha het 3 phut, roi bao "khong giai duoc 0 vong", va nhanh xu
-- ly loi ben duoi se TRA SO va dung ca luot dang ky - trong khi luot do dang
-- chay hoan hao, chi la de bai de hon du kien.
--
-- Man OTP di truoc thi bo qua toan bo phan giai captcha.
--==================================================================
local CHO_XEM_CO_OTP = 10   -- giay, ngo xem co ra thang OTP khong

local ra_thang_otp =
    waitcolorText(459, 967, 0xe7e7e6, CHO_XEM_CO_OTP, 1, "Xem co captcha khong") ~= 0

if ra_thang_otp then
    LOG("[captcha] khong hien captcha - ra thang man OTP, bo qua phan giai")
else

--==================================================================
-- TU GIAI CAPTCHA
--
-- Truoc day dong duoi la waitcolorText(..., 10000, ...) - ngoi cho NGUOI giai
-- tay. Gio giao cho captcha_solver.lua: chup man hinh, doc de bai bang OCR,
-- gui anh len Vision server, bam cac o duoc tra ve.
--
-- Ep ve che do MOT LAN, vi day la luong dang ky that:
--   SOAK = false        giai xong tra quyen dieu khien lai day
--   AUTO_TRIGGER=false  KHONG tu bam 送信 - so nay la so THUE, moi lan bam la
--                       mot tin nhan va mot lan tru diem
--   TRIGGER_MAX = 0     chot thu hai cho dieu tren
--   RESET_SCRIPT = ""   khong mo lai app + nhap so ao giua chung (se pha nat
--                       phien dang ky dang do)
--==================================================================
_G.CAPTCHA_OVERRIDE = {
    SOAK         = false,
    SOAK_SOLVES  = 1,
    AUTO_TRIGGER = false,
    TRIGGER_MAX  = 0,
    RESET_SCRIPT = "",
    LOG_PATH     = SCRIPT_DIR .. "/aeon_captcha_log.txt",
}
_G.CAPTCHA_RESULT = nil

-- Luu anh bang captcha moi vong vao dbg/, de khi giai sai con co bang chung ma
-- xem lai. Khong co anh thi chi biet "server tim thay 0 o" chu khong biet luc
-- do tren man hinh CO gi - va do la khac biet giua sua duoc va doan mo.
--
-- Anh cu bi xoa moi lan chay: file trung ten cua lan truoc se lam phan tich
-- doc nham bang. Tat di thi dat _G.CAPTCHA_DEBUG_DIR = nil.
_G.CAPTCHA_DEBUG_DIR = SCRIPT_DIR .. "/dbg/"
sys.rm_rf(_G.CAPTCHA_DEBUG_DIR)
sys.mkdir_p(_G.CAPTCHA_DEBUG_DIR)

local solver_path = SCRIPT_DIR .. "/captcha_solver.lua"
if file.exists(solver_path) then
    LOG("[captcha] tu giai...")
    local ok_run, err = pcall(dofile, solver_path)
    if not ok_run then
        LOG("[captcha] loi khi chay bo giai: " .. tostring(err))
    end
else
    LOG("[captcha] thieu " .. solver_path)
end

--==================================================================
-- CHOT CUOI: phai THAY man hinh OTP roi moi di tiep. Khong qua duoc thi BAO
-- LOI VA DUNG NGAY de con vao xem, khong ngoi cho va khong chay tiep.
--
-- Ban cu la waitcolorText(..., 10000, ...). Doc lai ham trong main_2.lua thi
-- moi luot nghi 1000ms, tuc cho toi 10000 GIAY = 2 gio 47 phut. Va gia tri tra
-- ve bi bo qua: het gio no tra 0, script van chay tiep, bam o OTP tren man hinh
-- con nguyen captcha roi go OTP vao cho trong - ca luot dang ky hong am tham
-- trong khi SO THUE VAN MAT TIEN. Hong ma khong biet hong o dau.
--==================================================================
local CHO_MAN_OTP = 30   -- giay, cho man OTP hien ra sau khi captcha qua

local function bao_loi_va_dung(ly_do)
    -- Tra so lai truoc: luot nay hong roi, so thue khong dung duoc nua, tra lai
    -- thi con duoc hoan diem.
    local tra_duoc = sms_release(id)
    -- Noi cac dong bang ky tu xuong dong. Dung string.char(10) chu khong go
    -- dau xuong dong thang vao giua chuoi Lua: lam vay la loi cu phap va CA
    -- FILE khong nap duoc, chu khong phai chi dong nay hong.
    local tin = table.concat({
        "CAPTCHA HONG - da dung",
        "",
        ly_do,
        "so: " .. tostring(phone) .. "  (id " .. tostring(id) .. ")",
        "tra so: " .. (tra_duoc and "OK - da hoan diem" or "THAT BAI"),
        "",
        "xem log: aeon_captcha_log.txt",
    }, string.char(10))
    LOG("[captcha] DUNG - " .. ly_do)
    sys.alert(tin)
    os.exit()
end

-- Ngo man OTP TRUOC khi ket toi bo giai. No co the bao "khong giai duoc" chi
-- vi khong co captcha nao de giai (kiem tra som o tren cham mot nhip vi mang),
-- va luc do man OTP da nam san day roi.
local co_man_otp =
    waitcolorText(459, 967, 0xe7e7e6,496, 208, 0xe6e6e6, CHO_MAN_OTP, 1, "Chờ giải captcha OK") ~= 0

if not co_man_otp then
    local r = _G.CAPTCHA_RESULT
    if r and r.ok then
        -- Bo giai bao xong ma man OTP khong hien: hai thu khac nhau, phai noi
        -- ro la cai nao - cai sau la van de toa do hoac luong app, khong phai
        -- nhan dang.
        bao_loi_va_dung("bo giai bao XONG nhung man OTP khong hien sau "
            .. CHO_MAN_OTP .. "s")
    else
        bao_loi_va_dung("bo giai khong giai duoc sau "
            .. tostring(r and r.rounds or 0) .. " vong")
    end
end

end  -- het nhanh "co captcha"

sleep(200)
touch.tap(226, 649) sleep(2000) --Click nhập OTP
local code = sms_wait_otp(id, 180, 5)
if code then
    sys.input_text(code) sleep(5000)
    click_text_jp("次へ", 304, 649, 460, 892) sleep(2000) --Next OTP xong
else
    -- Het gio ma khong co OTP -> tra so lai de duoc hoan diem.
    sms_release(id)
    sys.alert("Khong nhan duoc OTP - da tra so")
    os.exit()
end

waitcolorText(626, 507, 0xe6f7cd, 121, 1, "Thông Tin")
sleep(2000)

local Passwd = "Bao6789@"
touch.tap(121, 840) sleep(1000) -- Pass 1
sys.input_text(Passwd) sleep(1000)
touch.tap(136, 866) sleep(2000) -- NEXT NHẬP TIẾP

sys.input_text(Passwd) sleep(1000)
touch.tap(136, 866) sleep(2000) -- NEXT NHẬP TIẾP

local ten_jp = JP_TEN[math.random(#JP_TEN)]
local ho_jp  = JP_HO[math.random(#JP_HO)]
local Name , Ho , Sei , CoThe = ten_jp[1], ho_jp[1], ten_jp[2], ho_jp[2]

sys.input_text(Name) sleep(1000)
touch.tap(136, 866) sleep(1200) -- NEXT NHẬP TIẾP - 1
sys.input_text(Ho) sleep(1000)
touch.tap(136, 866) sleep(1200) -- NEXT NHẬP TIẾP - 2
sys.input_text(Sei) sleep(1000)
touch.tap(136, 866) sleep(1200) -- NEXT NHẬP TIẾP - 3
sys.input_text(CoThe) sleep(1000)
touch.tap(136, 866) sleep(1200) -- NEXT NHẬP TIẾP - 4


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
touch.tap(449, 766) sleep(6000)

pcall(pasteboard.write, dong) -- Luu vao bo nho tam phone de dan
LOG("[data] copy clipboard: " .. dong)
waitcolorText(622, 519, 0xe7f7cd , 121 , 1, "Xác nhận thông tin")
sleep(2000)
keoxuong()
sleep(2000)

-- Nut "登録する" nen GRADIENT, khong co 1 mau dac -> khong dung colorgiong/
-- findColorAndClick duoc. Dung click_text_jp (xem dinh nghia dau file).
if not click_text_jp("登録する", 134, 626, 614, 710) then
    sys.alert("error không thấy nút xác nhận thông tin") os.exit()
end
sleep(2000)
waitcolorText(51, 429, 0x007aff,51, 432, 0x017afe, 121, 1, "nhập tiếp khu vực")
sleep(1000)
if colorgiong({571, 1183, 0xd14007}) then -- NEXT đỏ 1 tiếp khu vực
    touch.tap(571, 1183) sleep(4000)
end
waitcolorText(300, 343, 0xdf4042, 61, 1, "Chọn khu vực") sleep(1000)
if colorgiong({300, 343, 0xdf4042}) then 
    touch.tap(53, 443) -- + 1
    sleep(2000)
    waitcolorText(644, 247, 0xc8c7cc , 21 , 1, ">> 1 click 2") 
    sleep(2000)
    if colorgiong({644, 247, 0xc8c7cc}) then
        touch.tap(97, 309) -- 2
        sleep(4000)
        waitcolorText(596, 247, 0xc8c7cc, 21, 1, ">> 2 click 7") sleep(1000)
        if colorgiong({596, 247, 0xc8c7cc}) then
            touch.tap(101, 907) sleep(4000) -- CLick số 7
        end
        waitcolorText(54, 189, 0xdadad9, 21, 1, "Ngôi sao") sleep(1000)
        keoxuong()
        sleep(2000)
        touch.tap(173, 676) -- Click cửa hàng 6 dưới đếm l
        sleep(2000)
        waitcolorText(300, 343, 0xdf4042, 31, 1, "Chọn khu vực OK") sleep(1000)
        if not colorgiong({300, 343, 0xdf4042}) then
            sys.alert("Không chọn xác nhận") os.exit()
        end
        touch.tap(567, 1266) -- NEXT đỏ 2
        sleep(2000)
        waitcolorText(384, 301, 0xdc7472 , 121, 1, "Thanks you!..") sleep(2000)
        if colorgiong({384, 301, 0xdc7472}) then
            touch.tap(50, 82) sleep(2000)
            waitcolorText(598, 968, 0xd14007, 21, 1, "Home AEON") sleep(1000)
        end
        -- Luu lai thong tin tai khoan vua tao xong de con dang nhap lai sau nay.
        LOG("[data] " .. dong)
        if colorgiong({598, 968, 0xd14007}) then -- HOME AEON OK
            dofile(BAMBOX)
        end
    end
end
