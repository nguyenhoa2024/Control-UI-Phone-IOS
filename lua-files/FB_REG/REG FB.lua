--REG FB Laptop 1.0.0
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
        sys.log("LUA ERROR: " .. name .. " -> " .. tostring(res))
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

local q = safe_require("main_2")
if type(q) ~= "table" then
    sys.alert("main_2.lua loi/khong load duoc")
    os.exit()
end

-- pcall: may thieu luasocket thi require tran chet ngay luc load
local ok_sh, _sh = pcall(require, "socket.http")
local ok_lt, _lt = pcall(require, "ltn12")
local socket_http = (ok_sh and type(_sh) == "table") and _sh or nil
local ltn12       = (ok_lt and type(_lt) == "table") and _lt or nil
if socket_http then socket_http.TIMEOUT = 20 end   -- khong co thi request treo vo han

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
local findColorAndClick = q.findColorAndClick
local Check_findTextAndClick = q.Check_findTextAndClick
local DocFile = q.DocFile
local GhiFile = q.GhiFile                      -- mode "a" - ghi noi tiep
local GhiFile_XongXoa = q.GhiFile_XongXoa      -- mode "w" - ghi de
local splitString = q.splitString
local trim = q.trim
local close_all_app = q.close_all_app
local ip_local = q.ip_local
local Send_LOCAL = q.Send_LOCAL
local wipe_xxte = q.wipe_xxte
local random_contacts = q.random_contacts
local wipeFBClean = q.wipeFBClean
local Backup_RRS = q.Backup_RRS
local ResetData = q.ResetData
local Restore = q.Restore
local showtoast_view = q.showtoast_view

-- ========== CONFIG ==========
local LUA_BASE_URL     = "https://view.clonesnew.com"
local LUA_API_KEY      = "ck_bb12dcf85541f755c6939cce11c81ab8831bbf1a40a83a81"
local LUA_SERVER_DIR   = "FB_REG"

local Token_NguyenHuu = "d04bb14f4a97b7208208ada153a903f747ae59d58a6754a43dc167ddf6ed73b9"
local CCS3_APIK       = "49788a28ad9efb2e"
local DV_APIK         = "yiFGMhENQJ9guIpvIRKpx8O8m"
local CHECKOTPGMAIL_TOKEN = "ca7587f1f6d64866ab23364e73a3ec30"
local UPDATE_FILES = { "main_2.lua", "Xuat_cookie_EAAG.lua", "REG FB.lua" }

local UA_HEADER = {["User-Agent"] = "Mozilla/5.0 (iPhone; CPU iPhone OS 14_0 like Mac OS X)"}

-- Nguon mua mail/so, xoay vong theo thu tu nay. Chi so luu file nen giu duoc qua
-- cac lan chay. Danh sach nay se duoc SERVER GHI DE lai moi vong (xem
-- capnhat_MP_NGUON ben duoi) - gia tri o day chi la fallback khi chua goi duoc
-- server lan nao / server hong va chua co cache.
--   phone   = so ccs3        -> OTP qua SMS/Call
--   mail    = gmail94        -> OTP doc bang order_id
--   hotmail = dongvan        -> OTP doc bang refresh_token + client_id
local MP_NGUON = { "mail", "hotmail", "phone" }
local MP_METHODS_URL = "https://view.clonesnew.com/api/reg/methods"
local REG_ACCOUNT_URL = "https://view.clonesnew.com/api/reg/account"  -- cong tac bat/tat reg tu xa

local OTP_MAX_TRY = 30     -- 5s/lan -> ~2.5 phut

-- ========== HELPERS ==========
local _log
local function nLog(msg)
    if _log == nil then
        local g = rawget(_G, "nLog")
        _log = (type(g) == "function" and g) or (sys and sys.log) or false
    end
    if _log then pcall(_log, tostring(msg)) end
end

-- Nghi kieu nguoi. `ms` la muc TOI THIEU, jitter chi CONG THEM (toi da +them%).
-- 7% so lan co nhip lo dang 0.6-2.2s.
-- Ban truoc lay ms lam TAM (+-25%) nen nghi(1000) co luc chi ra 750ms - ngan hon
-- moc can cho (ban phim troi len, man ve xong) -> thao tac sau ban vao khoang
-- trong, luong nhay buoc. Chi duoc phep ngu LAU hon, khong duoc ngan hon.
local function nghi(ms, them)
    ms, them = ms or 500, them or 0.35
    local t = ms + math.random(0, math.floor(ms * them))
    if math.random(100) <= 7 then t = t + math.random(600, 2200) end
    sleep(t)
end

local function safe_url(url)   -- che token/apik, khong log lo API key
    return (tostring(url):gsub("([?&][Tt]oken=)[^&]*", "%1***"):gsub("([?&]apik=)[^&]*", "%1***"))
end

-- Lay Fname/Lname theo quoc gia tu server local.
local function get_name_local(country)
    local c = country or "auto"
    local url = "http://192.168.4.251:3001/api/names?n=1&country=" .. c
    local ok, code, _, body = pcall(http.get, url, 30)
    if not ok or code ~= 200 or not body or body == "" then return nil end
    local ok2, data = pcall(json.decode, body)
    if not ok2 or type(data) ~= "table" or type(data[1]) ~= "string" then return nil end
    local parts = splitString(data[1], "|")
    local f = parts[1] and string_trim(parts[1]) or nil
    local l = parts[2] and string_trim(parts[2]) or nil
    if not f or f == "" or not l or l == "" then return nil end
    return f, l
end

-- Parse JSON o MOI status code: gmail94 tra ly do kem HTTP 400
-- ({"success":false,"message":"No email available."}), chan `code ~= 200` la mat body.
-- code -1 = khong nhan duoc phan hoi nao (proxy/VPN rot, DNS, TLS) - khac han loi
-- nghiep vu co body. Proxy xoay IP thuong chi rot 1 nhip -> thu lai ngay 1 lan.
-- Loi hay gap: code -1 kem body "NSURLErrorDomain Code=-1005 The network connection
-- was lost" (_kCFStreamErrorCodeKey=57 = POSIX ENOTCONN). Ket noi bat tay xong roi
-- moi dut: iOS giu socket keep-alive giua cac lan goi, proxy dong socket nhan roi,
-- lan goi sau tai dung socket chet. Thu lai la mo connection moi -> thuong qua.
-- 3 luot, gian dan 0.7s roi 1.8s: 700ms doi khi chua du cho proxy xoay IP xong.
local HTTP_CHO = { 700, 1800 }

local function http_get_json(url, timeout, headers)
    local code, body
    for i = 1, 3 do
        local ok, c, _, b = pcall(http.get, url, timeout or 30, headers)
        if ok then code, body = c, b else code, body = nil, nil end
        if code and code ~= -1 then break end
        if HTTP_CHO[i] then sleep(HTTP_CHO[i]) end
    end

    local data
    if type(body) == "string" and body ~= "" then
        local ok_js, d = pcall(json.decode, body)
        if ok_js and type(d) == "table" then data = d end
    end
    if code ~= 200 or not data then
        nLog("http " .. tostring(code) .. ": " .. safe_url(url) .. " | " .. tostring(body):sub(1, 200))
    end
    return data, code, body
end

-- Mat mang that su (khong phai server tu choi): dap 1s/lan vao duong da chet la vo
-- ich, va luc mang ve de an rate-limit. Gian nhip ra.
local function la_mat_mang(code) return code == nil or code == -1 end

-- Moi nha cung cap dat ten key khac nhau: gmail94 = "message", chaycodeso3 = "Msg".
-- Lua phan biet hoa thuong nen phai liet ke du.
local function api_msg(data)
    if type(data) ~= "table" then return "" end
    local m = data.message or data.msg or data.Msg or data.Message or data.error
    return type(m) == "string" and m:lower() or ""
end


local function urlencode(s)
    return (tostring(s or ""):gsub("[^%w%-%.%_%~]", function(c)
        return string.format("%%%02X", string.byte(c))
    end))
end

local function download_lua_files(destDir)
    -- Thu ca 3 file du file truoc co loi hay khong, khong return som -> file nao
    -- tai duoc thi van duoc ghi, file loi thi giu ban cu. Tra ve false neu co
    -- BAT KY file nao loi (capnhat_lua_files se khong luu version, thu lai vong sau).
    local all_ok = true
    local headers = { ["X-API-Key"] = LUA_API_KEY }
    for _, name in ipairs(UPDATE_FILES) do
        local url = LUA_BASE_URL .. "/api/lua/download?path=" .. urlencode(LUA_SERVER_DIR .. "/" .. name)
        -- Retry 3 lan khi mat mang / server sap (code nil/-1)
        local ok_req, code, _, raw
        for i = 1, 3 do
            ok_req, code, _, raw = pcall(http.get, url, 30, headers)
            if not ok_req then code = nil end
            if code and code ~= -1 then break end
            if HTTP_CHO[i] then sleep(HTTP_CHO[i]) end
        end
        if not ok_req or code ~= 200 or not raw or #raw == 0 then
            nLog("download_lua_files: FAIL " .. name .. " code=" .. tostring(code)
                .. (la_mat_mang(code) and " (server sap/mat mang)" or ""))
            all_ok = false
        else
            local compiled = load(raw, "@" .. name)   -- validate cu phap truoc khi ghi de, tranh brick
            if not compiled then
                nLog("download_lua_files: " .. name .. " khong phai Lua hop le -> BO QUA, giu file cu")
                all_ok = false
            else
                file.writes(destDir .. "/" .. name, raw)
                nLog("download_lua_files: OK " .. name .. " (" .. #raw .. " bytes)")
            end
        end
    end
    return all_ok
end

-- Tra ve: destDir, updated(boolean) | nil neu loi
local function capnhat_lua_files(destDir)
    destDir = destDir or "/var/mobile/Media/1ferver/lua/scripts"
    local verfile = destDir .. "/.lua_backup.ver"
    local headers = { ["X-API-Key"] = LUA_API_KEY }

    -- Check version, server sap thi DOI cho den khi len lai moi chay tiep
    local url = LUA_BASE_URL .. "/api/lua/version"
    local sig, update_available
    while true do
        local ok_req, vcode, _, vbody
        for i = 1, 3 do
            ok_req, vcode, _, vbody = pcall(http.get, url, 30, headers)
            if not ok_req then vcode = nil end
            if vcode and vcode ~= -1 then break end
            if HTTP_CHO[i] then sleep(HTTP_CHO[i]) end
        end

        sig, update_available = nil, false
        if ok_req and vcode == 200 and type(vbody) == "string" and vbody ~= "" then
            local ok, v = pcall(json.decode, vbody)
            if ok and type(v) == "table" and v.ok == true and v.version then
                sig = tostring(v.version)
                update_available = (v.updateAvailable == true)
            end
        end
        if sig then break end  -- server tra loi ok -> thoat vong lap

        -- Server sap / mat mang / response hong -> doi roi thu lai
        nLog("capnhat_lua_files: server loi hoac sap (code=" .. tostring(vcode) .. ") -> doi server len...")
        sys.toast("Server sap (code " .. tostring(vcode) .. ") - dang doi server len...")
        nghi(30000)
    end

    if not update_available then
        nLog("capnhat_lua_files: server bao khong co update (version=" .. sig .. ") -> bo qua")
        return destDir, false
    end
    local oldsig = ""
    if file.exists(verfile) then
        oldsig = file.reads(verfile) or ""
    end
    if oldsig == sig then
        nLog("capnhat_lua_files: version trung (" .. sig .. ") -> da moi nhat, bo qua")
        return destDir, false
    end
    nLog("capnhat_lua_files: version moi=" .. sig .. " cu=" .. tostring(oldsig) .. " -> tai ve")

    if sys and sys.mkdir_p then sys.mkdir_p(destDir)
    elseif file.make_dir then file.make_dir(destDir) end
    if not download_lua_files(destDir) then
        nLog("capnhat_lua_files: tai file loi giua chung -> KHONG luu hash (thu lai vong sau)")
        return nil
    end
    file.writes(verfile, sig)
    if file.reads(verfile) ~= sig then
        nLog("capnhat_lua_files: CANH BAO ghi .lua_backup.ver that bai -> KHONG reload (tranh loop)")
        return destDir, false
    end
    nLog("capnhat_lua_files: DA CAP NHAT ban moi (version=" .. sig .. ") -> " .. destDir)
    return destDir, true
end

-- ========== DANH SACH NGUON TU SERVER ==========
-- Server bat/tat tung nguon tu xa (het tien 1 API, dang bao tri...) khong can
-- update code tren tung may. Goi truoc MOI vong dang ky (ranh gioi round, luc
-- chua dam do gi ca) nen doi list giua chung khong lam vo luot dang chay.
--
-- Ky vong {"ok":true,"methods":["mail","hotmail","phone"]} nhung KHONG loc theo 1
-- danh sach ten co dinh o day - server co the doi format/them nguon sau nay. Chi
-- doi hoi toi thieu: ok==true, methods la mang khong rong toan string. Nguon nao
-- code chua ho tro thi lay_nguon() tu bo qua luc dispatch, khong crash script.
--
-- Cache ra file de con dung khi server sap/mang mat: goi thanh cong thi luu, goi
-- hong thi doc lai cache thay vi rot thang ve MP_NGUON hardcode luc khai bao.
local function capnhat_MP_NGUON()
    local data, code = http_get_json(MP_METHODS_URL, 15, UA_HEADER)
    local methods = data and data.ok == true and data.methods

    if type(methods) == "table" and #methods > 0 then
        local list = {}
        for _, m in ipairs(methods) do
            if type(m) == "string" and m ~= "" then list[#list + 1] = m:lower() end
        end
        if #list > 0 then
            MP_NGUON = list
            GhiFile_XongXoa(table.concat(list, ","), "nguon_methods_cache.txt")
            nLog("capnhat_MP_NGUON: server -> " .. table.concat(list, ","))
            return true
        end
    end

    local cached = atrim(DocFile("nguon_methods_cache.txt") or "")
    local list = cached ~= "" and splitString(cached, ",") or {}
    if #list > 0 then
        MP_NGUON = list
        nLog("capnhat_MP_NGUON: server loi (code=" .. tostring(code) .. ") -> dung cache: " .. cached)
    else
        nLog("capnhat_MP_NGUON: server loi (code=" .. tostring(code) .. "), khong co cache -> giu MP_NGUON hien tai")
    end
    return false
end

-- ========== CONG TAC BAT/TAT REG TU XA ==========
-- Tra: enabled true/false, hoac nil khi KHONG xac dinh duoc (server loi/sap, vd
-- tra 500). Truoc day loi thi mac dinh cho chay tiep (return true) - nguy hiem:
-- server sap ma van reg thi khong ai tat duoc tu xa. Gio loi = nil, bat cho
-- cho_reg_enabled cho den khi server tra ve ro rang enabled=true moi chay.
local function check_reg_enabled()
    local data, code = http_get_json(REG_ACCOUNT_URL, 15, UA_HEADER)
    if type(data) == "table" and data.ok == true and data.enabled ~= nil then
        return data.enabled == true, code
    end
    nLog("check_reg_enabled: server loi (code=" .. tostring(code) .. ") -> chua xac dinh, cho server len")
    return nil, code
end

local function cho_reg_enabled()
    while true do
        local enabled, code = check_reg_enabled()
        if enabled == true then return end

        if enabled == false then
            nLog("cho_reg_enabled: server dang tat reg -> doi update")
            sys.toast("Dang cho: reg tat / cho update")
        else
            nLog("cho_reg_enabled: server loi (code=" .. tostring(code) .. ") -> doi server len roi moi check lai")
            sys.toast("Server loi (code " .. tostring(code) .. ") - dang cho server len...")
        end
        nghi(30000)
    end
end

-- ========== GMAIL94 ==========
-- Lap 1s/vong den khi ra mail. Chi thoat som khi token sai / het tien - 2 loi do
-- retry vo han cung the, khong chan la treo may vinh vien.
-- max_try nil = lap vo han; co so = bo cuoc sau bay nhieu luot (de xoay vong nguon).
-- Tra: email, order_id | nil, ly_do
function getmail_nguyenhuu(token, max_try)
    if type(token) ~= "string" or token == "" then return nil, "token rong" end
    local url = "https://gmail94.com/api/otp/create?token=" .. token .. "&service=facebook"

    local i = 0
    while true do
        i = i + 1
        local data, code = http_get_json(url, 30, UA_HEADER)
        local d = type(data) == "table" and data.data or nil

        if data and (data.success == true or data.status == "success")
            and type(d) == "table"
            and type(d.email) == "string" and d.email ~= ""
            and (type(d.order_id) == "string" or type(d.order_id) == "number") then
            nLog("getmail: OK " .. d.email .. " | " .. tostring(d.order_id))
            return d.email, d.order_id
        end

        local msg = api_msg(data)
        if code == 401 or code == 403 or msg:find("token", 1, true) then
            return nil, "token sai: " .. msg
        end
        if msg:find("balance", 1, true) or msg:find("insufficient", 1, true) then
            return nil, "het tien: " .. msg
        end

        if max_try and i >= max_try then
            nLog("getmail_nguyenhuu: het " .. max_try .. " luot -> nhuong nguon khac")
            return nil, "het luot"
        end

        -- "No email available." = het hang, tam thoi -> cho tiep
        local net = la_mat_mang(code)
        sys.toast((net and "Mat mang " or "Buy Gmail94 ") .. i
            .. (msg ~= "" and (" - " .. msg) or ""))
        if msg ~= "" then nLog("getmail " .. i .. " [" .. tostring(code) .. "]: " .. msg) end
        sleep(1000)
    end
end

-- Tra: otp (string) | nil
function getotpmail_nguyenhuu(order_id, token, max_retry)
    if not order_id or type(token) ~= "string" or token == "" then return nil end
    max_retry = max_retry or OTP_MAX_TRY
    local url = "https://gmail94.com/api/otp/read?token=" .. token
        .. "&order_id=" .. tostring(order_id) .. "&service=facebook"

    for i = 1, max_retry do
        sys.toast("Get OTP Gmail94 " .. i .. "/" .. max_retry)
        local data = http_get_json(url, 20, UA_HEADER)
        -- type() check chu khong chi truthy: json.decode co the tra "null" thanh
        -- 1 sentinel van truthy trong Lua, khong phai nil - truthy-only se an nham.
        if data and data.success == true and type(data.otp) == "string" and data.otp ~= "" then
            nLog("getotp: " .. tostring(data.otp))
            return tostring(data.otp)
        end
        if i < max_retry then sleep(2000) end
    end

    nLog("getotp: timeout")
    return nil
end

-- ========== CHAYCODESO3 (SMS/Call) ==========
-- ResponseCode == 0 la OK, khac 0 thi Msg noi ly do.
-- max_try nil = lap vo han; co so = bo cuoc sau bay nhieu luot (de xoay vong nguon).
-- Tra: id, number | nil, ly_do
function getnumber_ccs3(appId, carrier, max_try)
    local url = "https://chaycodeso3.com/api?act=number&apik=" .. CCS3_APIK
        .. "&appId=" .. (appId or "1001") .. "&carrier=" .. (carrier or "Viettel")

    local i = 0
    while true do
        i = i + 1
        local data, code = http_get_json(url, 30, UA_HEADER)
        local r = type(data) == "table" and data.Result or nil

        -- type() check chu khong chi truthy: json.decode co the tra "null" thanh
        -- 1 sentinel van truthy trong Lua, khong phai nil - truthy-only se an nham.
        if data and tonumber(data.ResponseCode) == 0 and type(r) == "table"
            and (type(r.Id) == "string" or type(r.Id) == "number")
            and (type(r.Number) == "string" or type(r.Number) == "number") and tostring(r.Number) ~= "" then
            nLog("ccs3: " .. tostring(r.Number) .. " | id " .. tostring(r.Id) .. " | bal " .. tostring(r.Balance))
            return r.Id, tostring(r.Number)
        end

        local msg = api_msg(data)
        if code == 401 or code == 403 or msg:find("apik", 1, true) then return nil, "apik sai: " .. msg end
        if msg:find("balance", 1, true) or msg:find("khong du", 1, true) then return nil, "het tien: " .. msg end

        if max_try and i >= max_try then
            nLog("getnumber_ccs3: het " .. max_try .. " luot -> nhuong nguon khac")
            return nil, "het luot"
        end

        local net = la_mat_mang(code)
        sys.toast((net and "Mat mang " or "Get so CCS3 ") .. i
            .. (msg ~= "" and (" - " .. msg) or ""))
        sleep(net and 5000 or 1000)
    end
end

-- SMS va Call deu co san field Code. Tra: code, sms, is_call | nil
function getcode_ccs3(id, max_retry)
    if not id then nLog("getcode_ccs3: THIEU id -> khong goi API") return nil end
    max_retry = max_retry or OTP_MAX_TRY
    local url = "https://chaycodeso3.com/api?act=code&apik=" .. CCS3_APIK .. "&id=" .. tostring(id)

    -- So da mua roi = da mat tien. Luot hong vi MANG khong tinh vao max_retry,
    -- khong thi proxy chap chon vai phut la doi luot xong ma OTP chua kip ve.
    local i, hong_mang = 0, 0
    while i < max_retry do
        local data, code = http_get_json(url, 20, UA_HEADER)
        local r = type(data) == "table" and data.Result or nil

        -- type() check chu khong chi truthy: json.decode co the tra "null" thanh
        -- 1 sentinel van truthy trong Lua, khong phai nil - truthy-only se an nham.
        if data and tonumber(data.ResponseCode) == 0 and type(r) == "table"
            and (type(r.Code) == "string" or type(r.Code) == "number") and tostring(r.Code) ~= "" then
            nLog("ccs3 code: " .. tostring(r.Code) .. (r.IsCall == true and " [CALL]" or " [SMS]"))
            return tostring(r.Code), r.SMS, r.IsCall == true
        end

        if la_mat_mang(code) then
            hong_mang = hong_mang + 1
            if hong_mang > 20 then
                nLog("ccs3 code: mat mang 20 luot lien -> bo")
                return nil
            end
            sys.toast("Mat mang, cho OTP... (" .. hong_mang .. ")")
            sleep(5000)
        else
            i = i + 1
            sys.toast("Get OTP CCS3 " .. i .. "/" .. max_retry)
            if i < max_retry then sleep(2000) end
        end
    end

    nLog("ccs3 code: timeout sau " .. max_retry .. " luot")
    return nil
end

-- ========== DONGVAN (hotmail/outlook) ==========
-- Mua : GET /user/buy -> data.data.list_data[1] = "email|password|refresh_token|client_id"
-- OTP : POST tools.dongvanfb.net/api/get_code_oauth2 -> { status, from, code }
-- Ban goc con duong thu 2 la class Hotmail OAuth2 + Graph API; khong port vi
-- endpoint tren lam duoc dung viec do chi bang 1 request.

-- Tra: email, { refresh_token=, client_id=, password= } | nil
function getmail_dongvan(max_try)
    local types, idx = { 1, 2 , 5 , 6}, 1          -- xoay account_type nhu ban goc
    max_try = max_try or 4

    for i = 1, max_try do
        local url = "https://api.dongvanfb.net/user/buy?apikey=" .. DV_APIK
            .. "&account_type=" .. types[idx] .. "&quality=1&type=full"
        idx = idx % #types + 1

        local data = http_get_json(url, 60, UA_HEADER)
        local list = data and data.data and data.data.list_data
        if type(list) == "table" and #list > 0 then
            local dong = tostring(list[1]):gsub("[%c\r\n]", "")
            local email, pass, refresh, cid = dong:match("([^|]+)|([^|]+)|([^|]+)|(.+)")
            if email and refresh and cid then
                nLog("dongvan: " .. email)
                return email, { refresh_token = refresh, client_id = cid, password = pass }
            end
            nLog("dongvan: dong sai format -> " .. dong:sub(1, 60))
        end

        sys.toast("Buy Dongvan " .. i .. "/" .. max_try)
        if i < max_try then sleep(1000) end
    end
    return nil
end

-- ===== Duong 1: API san cua dongvan, 1 request =====
local function dv_otp_api(email, tk)
    local body = json.encode({
        email = email, refresh_token = tk.refresh_token,
        client_id = tk.client_id, type = "facebook",
    })
    local ok, code, _, res = pcall(http.post,
        "https://tools.dongvanfb.net/api/get_code_oauth2", 60,
        { ["Content-Type"] = "application/json", ["Accept"] = "application/json" }, body)
    if not (ok and code == 200 and type(res) == "string") then return nil end

    local ok2, d = pcall(json.decode, res)
    -- Bat buoc doi chieu `from`: hop thu con mail quang cao, khong loc thi vo phai
    -- ma cua dich vu khac. type() check d.code chu khong chi truthy: json.decode
    -- co the tra "null" thanh 1 sentinel van truthy, khong phai nil.
    if ok2 and type(d) == "table" and d.status
        and tostring(d.from or ""):lower():find("facebookmail", 1, true)
        and type(d.code) == "string" and d.code ~= "" then
        return d.code
    end
    return nil
end

-- ===== Duong 2: OAuth2 Microsoft + Graph, doc thang inbox =====
-- Nang hon duong 1 nhung van chay duoc luc tools.dongvanfb.net treo.
local function dv_access_token(tk)
    local body = "client_id=" .. tk.client_id
        .. "&grant_type=refresh_token&refresh_token=" .. tk.refresh_token
        .. "&scope=https://graph.microsoft.com/.default offline_access"
    local ok, _, _, res = pcall(http.post,
        "https://login.microsoftonline.com/common/oauth2/v2.0/token", 30,
        { ["Content-Type"] = "application/x-www-form-urlencoded" }, body)
    if not ok or type(res) ~= "string" then return nil end
    return res:match('"access_token"%s*:%s*"([^"]+)"')
end

local function dv_otp_graph(token)
    if not token then return nil end
    local ok, _, _, res = pcall(http.get,
        "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$top=3&$orderby=receivedDateTime desc",
        30, { ["Authorization"] = "Bearer " .. token })
    if not ok or type(res) ~= "string" then return nil end

    local from = res:match('"address"%s*:%s*"([^"]+)"')
    if not (from and from:lower():find("facebookmail", 1, true)) then return nil end
    -- Ban goc bat "%d+" -> tieu de kieu "1 thong bao moi" cung dinh. Ma FB it nhat
    -- 5 chu so nen chan san 4 tro len.
    local subject = res:match('"subject"%s*:%s*"([^"]+)"')
    local body    = res:match('"bodyPreview"%s*:%s*"([^"]+)"')
    return (subject or ""):match("%d%d%d%d+") or (body or ""):match("%d%d%d%d+")
end

-- Thu CA HAI duong moi vong: API dongvan truoc (nhanh), khong ra thi doc inbox qua
-- Graph. Mot duong hong thi duong kia van lay duoc.
-- Tra: otp | nil
function getotp_dongvan(email, tk, vong)
    if not (email and type(tk) == "table" and tk.refresh_token and tk.client_id) then
        nLog("getotp_dongvan: THIEU thong tin mail")
        return nil
    end
    vong = vong or 15

    local token     -- access_token xin 1 lan roi dung lai
    for i = 1, vong do
        sys.toast("OTP Dongvan " .. i .. "/" .. vong)

        local otp = dv_otp_api(email, tk)
        if otp then nLog("dongvan otp [api]: " .. otp) return otp end

        if not token then token = dv_access_token(tk) end
        otp = dv_otp_graph(token)
        if otp then nLog("dongvan otp [graph]: " .. otp) return otp end

        -- Token co han; 5 vong khong ra thi vut di xin lai
        if i % 5 == 0 then token = nil end
        if i < vong then sleep(2000) end
    end

    nLog("getotp_dongvan: timeout ca 2 duong")
    return nil
end

--wipeFBClean()
--sleep(4000)

---- ========== MAIN ==========
--local email, order_id = getmail_nguyenhuu(Token_NguyenHuu)
--if not email then
--    sys.alert("Khong mua duoc mail: " .. tostring(order_id))
--    os.exit()
--end
--
--sys.input_text(email)
---- local otp = getotpmail_nguyenhuu(order_id, Token_NguyenHuu)

-- ========== CHECKOTPGMAIL ==========
-- POST /otp-orders {service} -> data.{order_id,email}. GET /otp-orders/{id}?include=body
-- -> data.otp khi co ma.
-- Tra: email, order_id | nil, ly_do
function getmail_checkotpgmail(max_try)
    local url = "https://checkotpgmail.live/api/v3/otp-orders"
    local body = json.encode({ service = "facebook" })
    local header = { ["Authorization"] = "Bearer " .. CHECKOTPGMAIL_TOKEN, ["Content-Type"] = "application/json" }

    local i = 0
    while true do
        i = i + 1
        local ok, code, _, res = pcall(http.post, url, 30, header, body)
        if not ok then code = nil end
        local data
        if ok and type(res) == "string" then
            local ok_js, d = pcall(json.decode, res)
            if ok_js and type(d) == "table" then data = d end
        end
        local d = type(data) == "table" and data.data or nil

        if data and data.success == true and type(d) == "table"
            and type(d.email) == "string" and d.email ~= ""
            and (type(d.order_id) == "string" or type(d.order_id) == "number") then
            nLog("checkotpgmail: OK " .. d.email .. " | " .. tostring(d.order_id))
            return d.email, d.order_id
        end

        local errcode = data and data.code
        if errcode == "INSUFFICIENT_BALANCE" then
            return nil, "het tien: " .. tostring(data.message)
        end
        if code == 401 or code == 403 then
            return nil, "token sai"
        end

        if max_try and i >= max_try then
            nLog("getmail_checkotpgmail: het " .. max_try .. " luot -> nhuong nguon khac")
            return nil, "het luot"
        end

        local net = la_mat_mang(code)
        sys.toast((net and "Mat mang " or "Buy checkotpgmail ") .. i
            .. (errcode and (" - " .. tostring(errcode)) or ""))
        sleep(1000)
    end
end

-- Tra: otp (string) | nil
function getotpmail_checkotpgmail(order_id, max_retry)
    if not order_id then return nil end
    max_retry = max_retry or OTP_MAX_TRY
    local url = "https://checkotpgmail.live/api/v3/otp-orders/" .. tostring(order_id) .. "?include=body"
    local header = { ["Authorization"] = "Bearer " .. CHECKOTPGMAIL_TOKEN }

    for i = 1, max_retry do
        sys.toast("Get OTP checkotpgmail " .. i .. "/" .. max_retry)
        local ok, code, _, res = pcall(http.get, url, 20, header)
        local data
        if ok and type(res) == "string" then
            local ok_js, d = pcall(json.decode, res)
            if ok_js and type(d) == "table" then data = d end
        end
        local d = type(data) == "table" and data.data or nil

        if d and type(d.otp) == "string" and d.otp ~= "" then
            nLog("checkotpgmail otp: " .. d.otp)
            return d.otp
        end
        if i < max_retry then sleep(2000) end
    end

    nLog("checkotpgmail otp: timeout")
    return nil
end

-- ========== BAM TIEP + CHO QUA TRANG ==========
-- Mang lag / proxy rot thi bam "Tiep" xong FB dung yen tai cho. Bam roi sleep(2000)
-- di tiep la ca luong lech pha: ham sau cho mot man chua bao gio hien ra.
-- Ham nay coi la QUA TRANG khi moc cua man DANG dung bien mat, chua qua thi bam lai.
--   nut = vung nut Tiep         { x1, y1, x2, y2 }
--   moc = dau hieu man hien tai { text|{texts}, x1, y1, x2, y2 }
-- Tra: true = qua trang | false = ket
local function bam_tiep(nut, moc, lan, giay)
    lan, giay = lan or 3, giay or 21
    for l = 1, lan do
        -- FB bao loi mang thi dep dialog truoc, khong thi bam Tiep vo ich.
        -- Chua thay dialog that nen chi bat 2 chu chac chan; gap loi khac thi them.
        if findTextAndClick({ "Thu lai", "Try again" }, { 0, 300, 750, 1200 }) then
            nLog("bam_tiep: dep dialog loi mang")
            nghi(3000)
        end

        -- Nguoi that khong bam ngay khi man vua hien: co nhip nhin roi moi cham
        nghi(700, 0.5)
        local da_bam = findTextAndClick({ "Tiep" }, nut)

        for s = 1, giay do
            sleep(1000)
            if not Check_findTextAndClick(moc[1], moc[2], moc[3], moc[4], moc[5]) then
                return true
            end
            -- nut va moc la 2 vung khac nhau nen API luon quet OCR rieng, khong
            -- gop 1 lan duoc - giam tai bang cach quet lai "Tiep" 2s/lan thay vi
            -- moi giay (moc van quet moi giay vi la dieu kien dung vong lap).
            if not da_bam and s % 2 == 0 then
                da_bam = findTextAndClick({ "Tiep" }, nut)
            end
        end
        -- Ca luot van khong thay chu "Tiep" (lag qua nang / OCR khong doc duoc)
        -- -> bam mu 1 lan phong hop, roi sang lan bam ke tiep.
        if not da_bam then
            touch.tap(math.random(nut[1] + 40, nut[3] - 40),
                      math.random(nut[2] + 15, nut[4] - 15))
        end
        nLog("bam_tiep: van o man cu sau " .. giay .. "s -> bam lai (" .. l .. "/" .. lan .. ")")
    end
    nLog("bam_tiep: ket, khong qua duoc trang")
    return false
end

function open()
    app.run("com.facebook.Facebook") nghi(4000)
    waitcolorText(534, 1045, 0x0064e0,512, 755, 0x0064e0, 21, 1, "open FB ") nghi(2000)
    -- Nhieu text = CHUNG 1 bang (tim thay cai nao truoc thi bam cai do).
    -- Vung toa do la tham so 2, boc trong bang -> vao nhanh NEW cua main_2:
    -- randomOffset (bam lech ngau nhien trong khung chu) + verify tap an chua,
    -- thay vi nhanh OLD tap thang giua o toa do y het nhau moi lan.
    if findTextAndClick({"Bat dau", "Get started"}, {288, 991, 471, 1106})
    or findTextAndClick({"Tao tai", "Create"}, {232, 1090, 375, 1237}) then
       nghi(2000)
    end
    waitcolorText(146, 427, 0x98cda2,500, 514, 0x0064e0, 11, 1, "Tham gia FB") nghi(2000)
    if findTextAndClick("Tao tai", 224, 701, 365, 821) then
        nghi(2000)
        waitcolorText(500, 514, 0x0064e0, 21, 1, "Name")
    end

    if not Check_findTextAndClick({"Ban ten"}, {22, 123, 289, 246}) then
        error("open: khong thay man 'Ban ten'", 0)
    end
end

function name()
    if Check_findTextAndClick({"Ban ten"}, {22, 123, 289, 246}) then
        nghi(1200)

        -- Fname -> o ben phai (502,382), Lname -> o ben trai (153,383).
        local Fname, Lname = get_name_local("vn")
        if not Fname or Fname == "" or not Lname or Lname == "" then
            nLog("name: get_name_local fail -> fallback file local")
            Fname = (Fname and Fname ~= "" and Fname) or "Hong"
            Lname = (Lname and Lname ~= "" and Lname) or "Nguyen"
        end

        --Ho
        touch.tap(153, 383) nghi(600)
        sys.input_text(Lname) nghi(1000)
        touch.tap(502, 382) nghi(600)
        sys.input_text(Fname) nghi(1200)
        -- bam_tiep tu bam Next roi, bo touch.tap(374,514) o day: bam 2 lan thi lan
        -- 2 roi vao man NGAY SINH (y 444..621 trung o ngay + nut Tiep) -> nhay qua
        -- luon man ngay sinh ma chua keo gi.
        if not bam_tiep({ 285, 444, 476, 621 }, { "Ban ten", 22, 123, 289, 246 }) then
            error("name: khong qua duoc man 'Ban ten'", 0)
        end
        waitcolorText(511, 605, 0x0064e0, 21, 1, "Load NgÃ y Sinh")
    else
        error("name: khong thay man 'Ban ten'", 0)
    end
end

-- ========== NGAY SINH ==========
-- Do tren anh 750x1334. Banh Nam xep 2023..2029 tu tren xuong => nam CU o TREN,
-- lui ve qua khu la keo XUONG. Mac dinh picker = ngay hom nay.
local PICK_X = { day = 174, month = 334, year = 543 }
local PICK_Y = 1118                  -- tam dai chon (dai sang y 1085..1151)
local ROW_H  = 67                    -- = chieu cao dai chon
local COL_W  = 70                    -- nua chieu rong vung quet 1 cot
local TOL    = 14                    -- lech duoi bay nhieu px thi coi nhu dung hang
-- Cach mep duoi man >=100px: iPhone SE/iOS15 lay vuot-len-tu-mep-duoi lam cu chi
-- mo Control Center, dat tay o 1300 la iOS cuop thao tac.
local DRAG_LO, DRAG_HI = 940, 1230
local SUM = { 55, 445, 640, 495 }    -- o tom tat "ngay D thang M, YYYY" - doi chieu o day

-- Check_findTextAndClick KHONG tap, tra ve ca toa do -> dung de do vi tri.
local function _tim(x, want, y1, y2)
    local ok, info = Check_findTextAndClick(tostring(want), x - COL_W, y1, x + COL_W, y2)
    if ok and info and info.y then return info.y end
    return nil
end

-- 1 nhat keo `dpx` pixel (duong = xuong). Ease-out + jitter cho giong tay nguoi.
local function _nhat(x, dpx)
    local lo = math.max(DRAG_LO, DRAG_LO - dpx)
    local hi = math.min(DRAG_HI, DRAG_HI - dpx)
    if lo > hi then return end

    local y0    = math.random(lo, hi)
    local x0    = x + math.random(-6, 6)
    local steps = math.random(10, 16)

    touch.on(1, x0, y0)
    sleep(math.random(45, 90))
    for s = 1, steps do
        local p = 1 - (1 - s / steps) ^ 2       -- ease-out
        touch.move(1, x0 + math.random(-2, 2), math.floor(y0 + dpx * p))
        sleep(math.random(11, 24))
    end
    sleep(math.random(110, 190))                -- giu yen -> triet quan tinh
    touch.off(1, x0, math.floor(y0 + dpx))
end

-- Chi dung cho buoc chinh tinh (duoi 1 hang)
local function keo_px(x, dpx)
    if math.abs(dpx) >= 5 then _nhat(x, dpx) end
end

-- Chia nhat theo so hang NGUYEN, khong theo pixel: picker snap ve hang gan nhat
-- moi lan tha tay, chia theo pixel thi moi nhat mat phan le (350px = 5.22 hang ->
-- snap con 5). Nam can 6-7 nhat nen hut don gan 1.5 nam - dung la loi vua roi.
local function keo_hang(x, rows)
    if rows == 0 then return end
    local per  = math.max(1, math.floor((DRAG_HI - DRAG_LO) / ROW_H))
    local sign = rows > 0 and 1 or -1
    rows = math.abs(rows)
    while rows > 0 do
        local n = math.min(rows, per)
        _nhat(x, sign * n * ROW_H)
        rows = rows - n
        if rows > 0 then sleep(math.random(170, 380)) end
    end
end

-- Tra: nam, ok
function chon_ngay_sinh()
    local cur_y = tonumber(os.date("%Y")) or 2026
    -- Toi thieu 19: chon 18 thi ngay/thang random co the keo tuoi that xuong 17
    local age = math.random(19, 45)
    if math.random(100) <= 60 then age = math.random(22, 35) end
    local y = cur_y - age

    -- Ngay/Thang: FB khong quan tam gia tri, keo ngau nhien roi thoi
    keo_hang(PICK_X.day,   math.random(-8, 8))
    sleep(math.random(250, 600))
    keo_hang(PICK_X.month, math.random(-6, 6))
    sleep(math.random(250, 600))

    nLog(string.format("ngay sinh: nham %d (%d tuoi), keo %d hang", y, age, age))
    keo_hang(PICK_X.year, age)
    sleep(math.random(400, 800))

    -- Chinh tinh: tim nam dich tren banh, lech bao nhieu px keo bu bay nhieu.
    -- Khong thay thi zig zag ra dan tung hang de do lai.
    local ZIG, zi = { -1, 2, -3, 4, -5 }, 0
    for _ = 1, 8 do
        local yy = _tim(PICK_X.year, y, PICK_Y - 3 * ROW_H, PICK_Y + 3 * ROW_H)
        if yy then
            local dy = yy - PICK_Y
            if math.abs(dy) <= TOL then break end
            nLog("nam " .. y .. " lech " .. dy .. "px -> keo bu")
            keo_px(PICK_X.year, -dy)
        else
            zi = zi + 1
            if zi > #ZIG then break end
            nLog("chua thay " .. y .. " -> do lai, nhich " .. ZIG[zi] .. " hang")
            keo_hang(PICK_X.year, ZIG[zi])
        end
        sleep(math.random(300, 500))
    end

    local found = Check_findTextAndClick(tostring(y), SUM[1], SUM[2], SUM[3], SUM[4])
    local ok = found and true or false
    if not ok then
        -- FT_LOG = dump nguyen van OCR -> nhin log biet dang hien nam nao
        q.FT_LOG = true
        Check_findTextAndClick(tostring(y), SUM[1], SUM[2], SUM[3], SUM[4])
        q.FT_LOG = false
    end
    nLog(string.format("ngay sinh: nam %d (%d tuoi) -> %s", y, age, ok and "OK" or "SAI"))
    return y, ok
end

function NgaySinh()
    -- Tieu de "Ngay sinh cua ban la khi nao?" do duoc o x 37..669, y 156..203
    if Check_findTextAndClick("Ngay sinh", 20, 140, 700, 220) then
        nghi(1200)
        local y, ok = chon_ngay_sinh()
        --if not ok then
        --    sys.alert("Keo nam sinh sai (dinh " .. y .. ") - xem log")
        --    os.exit()
        --end
        nghi(1200)
        -- Nut "Tiep" xanh do duoc: x 32..717, y 558..645 (tam 374,602)
        if not bam_tiep({ 32, 558, 717, 645 }, { "Ngay sinh", 20, 140, 700, 220 }) then
            -- FB co the bao "Hinh nhu ban..." (nghi ngo ngay sinh) - dong dialog,
            -- keo lai ngay sinh khac roi bam lai truoc khi bo cuoc han.
            if Check_findTextAndClick({ "Hinh nhu ban" }, { 7, 489, 234, 620 }) then
                touch.tap(327, 461) nghi(2000)
                chon_ngay_sinh()
                nghi(1200)
                if not bam_tiep({ 32, 558, 717, 645 }, { "Ngay sinh", 20, 140, 700, 220 }) then
                    error("NgaySinh: khong qua duoc man 'Ngay sinh'", 0)
                end
            else
                error("NgaySinh: khong qua duoc man 'Ngay sinh'", 0)
            end
        end
    else
        error("NgaySinh: khong thay man 'Ngay sinh'", 0)
    end
end

-- Tra: "Nu" | "Nam" | nil
function GioiTinh()
    waitcolorText(492, 886, 0x0064e0, 21, 1, "Giá»›i TÃ­nh") nghi(1200)
    -- OCR hay nuot chu i trong "Giá»›i" -> ra "GiÃ³ tÃ­nh cÃºa ban lÃ  gi?". Bam vao
    -- "tinh cua ban" (OCR doc dung, va cac man khac trong luong khong co cum nay).
    if not Check_findTextAndClick({ "tinh cua ban", "Gioi tinh", "Gio tinh" },
        20, 140, 700, 220) then
        error("GioiTinh: khong thay man 'Gioi tinh'", 0)
    end
    nghi(1050)      -- doc cau hoi truoc khi chon

    -- v = vung quet bo theo tung hang (ke o y 462), y = nut tron du phong
    local GT = {
        { t = "Nu",  v = { 50, 362, 700, 458 }, y = 406 },
        { t = "Nam", v = { 50, 468, 700, 571 }, y = 518 },
    }
    local g = GT[math.random(2)]

    if not findTextAndClick({ g.t }, g.v) then
        touch.tap(662 + math.random(-14, 14), g.y + math.random(-12, 12))
    end
    nghi(900)

    if not bam_tiep({ 32, 838, 717, 925 },
             { { "tinh cua ban", "Gioi tinh", "Gio tinh" }, 20, 140, 700, 220 }) then
        error("GioiTinh: khong qua duoc man 'Gioi tinh'", 0)
    end
    nLog("GioiTinh: " .. g.t)
    return g.t
end

-- ========== MAIL / PHONE ==========
-- So do man PHONE (750x1334, ban phim dang bat):
--   Tieu de   y 156..203     O nhap  x 32..717, y 395..506
--   "Tiep"    x 32..717, y 636..723
--   Nut doi giao dien       x 32..717, y 748..835
-- Da do CA 2 man: bo cuc TRUNG KHIT tung pixel, chi khac chu tren nut doi
-- ("Dang ky bang email" <-> "Dang ky bang so di dong"). Ban phim bat hay tat
-- cung khong lam xe dich nut nao.
local MP_TITLE  = { 20, 130, 720, 215 }        -- CHI tieu de, khong cham nut duoi
local MP_O_NHAP = { 120, 420, 600, 490 }
local MP_TIEP   = { 32, 636, 717, 723 }
-- Vung nay CAT mat nua dau chu tren nut ("Dang ky bang email" x 240..506,
-- "Dang ky bang so di dong" x 208..539) nhung om tron TU CUOI - du de bat.
-- => phai tim "email" / "di dong", tim ca cum "bang email" la truot.
local MP_DOI_GD = { 379, 739, 592, 874 }
local MP_XOA    = { 662, 450 }                 -- nut X trong o nhap

local function nguon_ke_tiep()
    local i = tonumber(atrim(DocFile("nguon_reg.txt") or "")) or 0
    i = (i % #MP_NGUON) + 1
    GhiFile_XongXoa(tostring(i), "nguon_reg.txt")
    return i
end

-- Ghi NOI TIEP vao data_mailorphone.txt ngay khi mua duoc. Mua la da mat tien nen
-- phai luu truoc, con hong buoc sau thi van con data ma dung lai.
--   <thoi gian>|phone  |<so>  |<id>
--   <thoi gian>|mail   |<mail>|<order_id>
--   <thoi gian>|hotmail|<mail>|<pass>|<refresh_token>|<client_id>
local function ghi_data(kieu, val, id)
    local dong = os.date("%Y-%m-%d %H:%M:%S") .. "|" .. kieu .. "|" .. tostring(val)
    if kieu == "hotmail" then
        dong = dong .. "|" .. tostring(id.password)
            .. "|" .. tostring(id.refresh_token) .. "|" .. tostring(id.client_id)
    else
        dong = dong .. "|" .. tostring(id)
    end
    GhiFile(dong, "data_mailorphone.txt")      -- _write_file da tu them "\n"
    nLog("ghi_data: " .. dong)
end

-- Mua nguon theo vong xoay, nguon nao ra truoc thi dung nguon do. KHONG DUNG cho
-- toi khi co duoc mail/so - het 1 vong ma ca 3 nguon deu tra ve (vd het tien, apik
-- sai) thi nghi roi quay lai tu dau, mai mai (may chay 24/7, dung san 1 nguon la
-- ket ca luong).
-- max_try/nguon van bo nho de con nhuong luot, khong bi 1 nguon giu riet.
-- Tra: kieu, id, giatri   (khong bao gio tra nil)
--   `id` la thu Wait_OTP can: order_id (phone/mail) hoac bang token (hotmail)
local function lay_nguon(max_try)
    local vong = 0
    while true do
        vong = vong + 1
        local bat_dau = nguon_ke_tiep()

        for k = 0, #MP_NGUON - 1 do
            local kieu = MP_NGUON[((bat_dau - 1 + k) % #MP_NGUON) + 1]
            nLog("lay_nguon: thu " .. kieu)

            -- Dispatch TUONG MINH: nguon la lay tu server nen co the la ten chua
            -- ho tro (server doi format/them nguon moi). Roi vao "else" ngam dinh
            -- se BI COI LA hotmail va goi nham getmail_dongvan - phai bo qua ro
            -- rang, khong doan.
            local id, val
            if kieu == "phone" then
                id, val = getnumber_ccs3(nil, nil, max_try)
            elseif kieu == "mail" then
                val, id = getmail_nguyenhuu(Token_NguyenHuu, max_try)
                if not (val and id) then
                    val, id = getmail_checkotpgmail(max_try)
                    if val and id then id = "checkotpgmail:" .. id end
                end
            elseif kieu == "hotmail" then
                val, id = getmail_dongvan(max_try)
            else
                nLog("lay_nguon: '" .. tostring(kieu) .. "' chua co code xu ly -> bo qua")
            end

            if val and id then
                ghi_data(kieu, val, id)
                return kieu, id, val
            end
        end

        nLog("lay_nguon: het vong " .. vong .. ", ca " .. #MP_NGUON .. " nguon deu khong ra -> nghi roi thu lai")
        sys.toast("Het ca " .. #MP_NGUON .. " nguon, cho roi thu lai...")
        nghi(10000)
    end
end

-- hotmail cung nhap o man EMAIL, chi khac cho lay OTP
local function giao_dien_cua(kieu)
    return (kieu == "phone") and "phone" or "mail"
end

-- Dua giao dien ve dung kieu. Nhan dang bang TIEU DE (khong quet nut duoi, vi nut
-- do chua dung chu cua man kia -> nham).
local function chuyen_giao_dien(kieu)
    for _ = 1, 3 do
        -- Nhan dang bang chu "Email" (thuan ASCII, OCR khong nuot dau duoc). Bat
        -- "So di dong" thi rui ro: OCR hay lam rot chu co dau, vd "Giá»›i" -> "GiÃ³".
        -- Tieu de man phone khong he co chu email nen phan biet duoc chac chan.
        local o_mail = Check_findTextAndClick({ "Email" },
            MP_TITLE[1], MP_TITLE[2], MP_TITLE[3], MP_TITLE[4]) and true or false
        if (kieu == "mail") == o_mail then return true end

        nLog("chuyen_giao_dien: dang o " .. (o_mail and "mail" or "phone") .. " -> doi sang " .. kieu)
        if kieu == "mail" then
            findTextAndClick({ "email" }, MP_DOI_GD)
        else
            findTextAndClick({ "di dong", "so di dong" }, MP_DOI_GD)
        end
        nghi(3000)
    end
    nLog("chuyen_giao_dien: khong doi duoc sang " .. kieu)
    return false
end

-- Tra: kieu, id, giatri | nil.  Wait_OTP can kieu+id de lay OTP dung nha cung cap.
function Mail_Phone()
    local MOC = { { "So di dong", "Email" }, 9, 79, 408, 303 }
    local MAX_DOI = 3        -- MOI luot la MUA THEM 1 nguon = ton them tien

    waitcolorText(503, 687, 0x0064e0, 587, 662, 0x0064e0, 21, 1, "Phone-Mail") nghi(1200)
    if not Check_findTextAndClick(MOC[1], MOC[2], MOC[3], MOC[4], MOC[5]) then
        error("Mail_Phone: khong thay man nhap so/mail", 0)
    end

    for lan = 1, MAX_DOI do
        -- lay_nguon KHONG BAO GIO tra nil - no tu nghi roi thu lai neu het ca
        -- 3 nguon, den khi mua duoc moi thoi.
        local kieu, id, val = lay_nguon(8)

        -- Ra kieu nao thi dua giao dien ve dung kieu do.
        -- hotmail dung chung man EMAIL nen phai quy doi truoc khi so sanh.
        local gd = giao_dien_cua(kieu)
        if not chuyen_giao_dien(gd) then
            error("Khong chuyen duoc sang giao dien " .. gd, 0)
        end

        touch.tap(math.random(MP_O_NHAP[1], MP_O_NHAP[3]),
                  math.random(MP_O_NHAP[2], MP_O_NHAP[4]))
        nghi(1500)                          -- cho ban phim troi len roi moi go
        sys.input_text(val) nghi(1800)

        -- Bam 1 luot, cho 6s. Qua trang = FB nhan -> xong.
        if bam_tiep(MP_TIEP, MOC, 1, 6) then
            nLog("Mail_Phone: OK " .. kieu .. " = " .. val)
            return kieu, id, val
        end

        -- Con o man cu. Co the bi bao "gan day" / "vo hieu hoa", hoac chi la mang lag.
        if Check_findTextAndClick({ "vo hieu hoa" }, { 502, 475, 727, 616 })
        or Check_findTextAndClick({ "lien ket" }, { 260, 493, 461, 598 }) then
            nLog("Mail_Phone: " .. val .. " bi bao 'vo hieu hoa' -> doi nguon (" .. lan .. "/" .. MAX_DOI .. ")")
            sys.toast("Bi vo hieu hoa, doi nguon " .. lan .. "/" .. MAX_DOI)
            touch.tap(MP_XOA[1], MP_XOA[2]) nghi(1000)
            -- Dau X mau 0x666a72 - bam mu 1 lan xong tim dung mau nay de bam chinh xac.
            findColorAndClick(0x666a72, 592, 334, 739, 579) nghi(1500)
        elseif not Check_findTextAndClick({ "Gan day" }, { 26, 509, 252, 614 }) then
            if bam_tiep(MP_TIEP, MOC) then return kieu, id, val end
            error("Khong qua duoc man nhap " .. kieu, 0)
        else
            nLog("Mail_Phone: " .. val .. " bi bao 'gan day' -> doi nguon (" .. lan .. "/" .. MAX_DOI .. ")")
            sys.toast("Bi chan, doi nguon " .. lan .. "/" .. MAX_DOI)
            touch.tap(MP_XOA[1], MP_XOA[2]) nghi(1500)
            findColorAndClick(0x666a72, 592, 334, 739, 579) nghi(1500)
        end
    end
    error(MAX_DOI .. " nguon lien tiep deu bi 'gan day'", 0)
end

local function random_password()
    return randomString(1):upper() .. randomString(6) .. tostring(math.random(10, 99))
end

function Passwd()
    local Password = random_password()
    waitcolorText(532, 635, 0x0064e0, 21, 1, "Load Password") nghi(1200)
    if Check_findTextAndClick({"mat khau"},{60, 128, 439, 232}) then
        -- O nhap x 32..717 y 355..466, ne icon con mat o x 640..684
        touch.tap(math.random(80, 600), math.random(380, 440))
        nghi(1000)                          -- cho ban phim troi len
        sys.input_text(Password)
        nghi(1200)

        -- Nut "Tiep" x 32..717 y 586..673 (tam 374,630)
        if not bam_tiep({ 32, 586, 717, 673 }, { { "mat khau" }, 60, 128, 439, 232 }) then
            error("Passwd: khong qua duoc man mat khau", 0)
        end
        -- Global + file de Xuat_cookie_EAAG.lua doc dung mat khau vua nhap
        -- (xem _resolvePasswd trong file do).
        Passwd_FB = Password
        GhiFile_XongXoa(Password, "passwd.txt")
        nLog("Passwd: " .. Password)
        return Password
    else
        error("Passwd: khong thay man 'mat khau'", 0)
    end
end

function Toidongy()
    local MOC_Y = { "Toi dong y", 289, 1098, 482, 1209 }

    -- Cho man "Toi dong y" hien ra. Khong thay (FB co the da bo qua man nay,
    -- nhay thang vao OTP) -> khong can bam gi, thoat luon.
    waitcolorText(524, 1146, 0x0064e0, 31, 1, "TÃ´i Ä‘á»“ng Ã½")
    if not Check_findTextAndClick(MOC_Y[1], MOC_Y[2], MOC_Y[3], MOC_Y[4], MOC_Y[5]) then
        nLog("Toidongy: khong thay man 'Toi dong y' -> bo qua, chay tiep")
        return
    end
    nghi(1200)
    -- Man dieu khoan dai, nguoi that liec qua truoc khi bam
    nghi(2500, 0.45)

    -- Bam vao chu "Toi dong y", check mau man Load OTP xem qua trang chua;
    -- chua qua thi bam lai, toi da 5 lan.
    for l = 1, 5 do
        local found = findTextAndClick({ MOC_Y[1] }, { MOC_Y[2], MOC_Y[3], MOC_Y[4], MOC_Y[5] }, { verify = false })
        if not found then
            nLog("Toidongy: OK, khong con thay 'Toi dong y' (lan " .. l .. ")")
            return
        end

        local x = waitcolorText(504, 597, 0x0064e0, 21, 1, "Load OTP - next Toi dong y")
        if x ~= 0 then   -- waitcolorText tra 0 (van la truthy) khi khong thay -> phai so sanh ~= 0
            nLog("Toidongy: OK, qua duoc OTP sau lan bam " .. l)
            return
        end
        nLog("Toidongy: chua qua OTP -> bam lai Toi dong y (" .. l .. "/5)")
    end
    error("Toidongy: het luot, van chua qua duoc man 'Toi dong y'", 0)
end
-- `kieu`, `id`, `val` PHAI truyen tu Mail_Phone sang: chung la local trong ham do.
-- Moi nguon lay OTP mot kieu:
--   phone   -> ccs3 theo id
--   mail    -> gmail94 theo order_id
--   hotmail -> dongvan, can ca email lan bang token
function Wait_OTP(kieu, id, val)
    local FB = "com.facebook.Facebook"

    for lan = 1, 3 do
        waitcolorText(504, 597, 0x0064e0,455, 526, 0xcad2d8, 61, 1, "Load OTP") nghi(1200) 
        if Check_findTextAndClick({"Toi dong y"}, {289, 1098, 482, 1209}) then return false end
        if Check_findTextAndClick({"khong the dang ky"}, {252, 629, 518, 741}) then return false end
        if findTextAndClick({"Cho phep"},{415, 751, 637, 870}) then sleep(2000) end

        -- FB de nghi nhan ma qua WhatsApp -> bam lai "Gui lai SMS", cho ma gui
        -- roi bam vao o nhap ma de focus ban phim.
        if Check_findTextAndClick({"WhatsApp"}, {296, 103, 696, 438}) then
            findTextAndClick({"duoc ma"}, {384, 575, 587, 928})
            -- Cho toi 10s cho sheet "Gui ma qua SMS" hien ra roi bam luon, thay vi
            -- sleep co dinh 4s (co luc chua kip hien).
            sleep(4000)
            wait_text("SMS", 203, 372, 379, 784, 21, true)
            sleep(2000)
        end

        if Check_findTextAndClick({"Nhap ma"}, {20, 110, 300, 307}) then
            local otp
            if kieu == "hotmail" then
                for _ = 1, 5 do
                    otp = getotp_dongvan(val, id, 3)
                    if otp then break end
                    findTextAndClick({"duoc ma"}, {386, 559, 616, 885})
                    sleep(4000)
                    local got = wait_text({"Gui lai", "xac nhan"}, 31, 403, 399, 662, 41, true)
                    if not got then
                        -- Het thoi gian khong thay chu "Gui lai" -> dong FB mo lai,
                        -- cho man OTP load lai roi thao tac gui lai ma lan nua.
                        app.close(FB) nghi(3000)
                        app.run(FB)   nghi(8000)
                        waitcolorText(504, 597, 0x0064e0,455, 526, 0xcad2d8, 61, 1, "Load OTP")
                        sleep(2000)
                    end
                    sleep(2000)
                    -- FB co the hien them loi "Gui lai" giua luc cho OTP hotmail
                    -- -> bam de dep di roi tiep tuc check OTP.
                    --if findTextAndClick({"Gui lai", "xac nhan"}, {8, 379, 398, 691}) then
                    --    sleep(4000)
                    --end
                end
            elseif kieu == "mail" then
                local cid = tostring(id):match("^checkotpgmail:(.+)")
                for _ = 1, 5 do
                    if cid then
                        otp = getotpmail_checkotpgmail(cid, 12)
                    else
                        otp = getotpmail_nguyenhuu(id, Token_NguyenHuu, 12)
                    end
                    if otp then break end
                    findTextAndClick({"duoc ma"}, {386, 559, 616, 885})
                    sleep(4000)
                    local got = wait_text({"Gui lai", "xac nhan"}, 31, 403, 399, 662, 41, true)
                    if not got then
                        -- Het thoi gian khong thay chu "Gui lai" -> dong FB mo lai,
                        -- cho man OTP load lai roi thao tac gui lai ma lan nua.
                        app.close(FB) nghi(3000)
                        app.run(FB)   nghi(8000)
                        waitcolorText(504, 597, 0x0064e0,455, 526, 0xcad2d8, 61, 1, "Load OTP")
                        sleep(2000)
                    end
                    sleep(2000)
                    -- FB co the hien them loi "Gui lai" giua luc cho OTP mail
                    -- -> bam de dep di roi tiep tuc check OTP.
                    --if findTextAndClick({"Gui lai", "xac nhan"}, {8, 379, 398, 691}) then
                    --    sleep(4000)
                    --end
                end
            else
                otp = getcode_ccs3(id, 24)          -- 12 x 5s = 1 phut
                if not otp then
                    findTextAndClick({"duoc ma"}, {395, 455, 603, 948})
                    sleep(4000)
                    wait_text("SMS",203, 372, 379, 784, 41, true)
                    sleep(2000)
                    otp = getcode_ccs3(id, 24)      -- 24 x 5s = 2 phut nua, tong 3 phut
                end
            end
            if not otp then
                error("Khong lay duoc OTP (" .. tostring(kieu) .. " / " .. tostring(val) .. ")", 0)
            end
            nghi(2000)
            if findTextAndClick({"Ma xac nhan"},{29, 337, 306, 516}) then
                nghi(1500)                  -- cho ban phim troi len
            end
            -- "Dang xuat" chi xuat hien o hang cuoi sheet "Gui lai ma" -> danh dau
            -- chac chan sheet dang mo, tat bang dau X rieng cua sheet truoc khi go OTP.
            if Check_findTextAndClick({ "Dang xuat" }, { 35, 789, 311, 933 }) then
                nLog("Wait_OTP: dinh nham sheet 'Gui lai ma' -> tat X, cho load lai man nhap ma")
                touch.tap(54, 412)
                nghi(2000)
            end
            sys.input_text(otp) nghi(1800)
            -- OTP sai thi FB giu nguyen man -> tu bam lai Tiep toi da 3 lan. Neu
            -- dinh nham hien sheet "Gui lai ma" thi tat X truoc khi bam lai.s
            for _ = 1, 3 do
                findTextAndClick({ "Tiep" }, { 290, 522, 491, 891 })
                nghi(8000)
                -- Thay mau AVT = da qua OTP thanh cong, nhay ra chay dofile Xuat_cookie_EAAG.
                local avt = waitcolorText(456, 494, 0xcad2d8,589, 1202, 0x0866ff,380, 423, 0xacc0cc,159, 297, 0x666a72, 121 , 1, "AVT - Tiáº¿p")
                if avt ~= 0 then   -- waitcolorText tra 0 (van la truthy) khi khong thay -> phai so sanh ~= 0
                    sleep(4000)
                    return true
                end
                if Check_findTextAndClick({ "Nhap ma" }, { 20, 110, 300, 307 }) then
                    -- van con o man cu, vong lap tu bam lai
                elseif Check_findTextAndClick({ "Gui lai ma" }, { 13, 341, 238, 741 }) then
                    touch.tap(56, 414) nghi(1500)
                else
                    -- Xac nhan lai truoc khi ket luan qua trang: OCR co the doc
                    -- hut 1 nhip (toast loi/man dang ve lai) roi bao nham "khong
                    -- con thay Nhap ma" trong khi thuc te van o nguyen man cu.
                    nghi(1500)
                    if not Check_findTextAndClick({ "Nhap ma" }, { 20, 110, 300, 307 }) then
                        return true
                    end
                end
            end
            return false
        end
        -- Chua ra man OTP: dong FB mo lai roi cho tu dau. FB giu nguyen buoc dang ky
        -- dang do nen mo lai thuong nhay thang vao man nhap ma.
        if lan < 3 then
            nLog("Wait_OTP: chua thay man OTP -> dong FB mo lai (" .. lan .. "/3)")
            sys.toast("Load lai FB " .. lan .. "/3")
            app.close(FB) nghi(3000)
            app.run(FB)   nghi(8000)
            waitcolorText(504, 597, 0x0064e0, 61, 1, "Load OTP") nghi(1200) 
            if not Check_findTextAndClick({"Nhap ma"}, {28, 129, 452, 220}) then
                return
            end
        end
    end

    nLog("Wait_OTP: het 3 luot, khong vao duoc man OTP")
    return false
end

-- ========== SHADOWROCKET ==========
-- Scheme rieng cua Shadowrocket (xac nhan tu README chinh thuc cua app, khong
-- doan): shadowrocket://connect | disconnect | toggle | connectivity-test ...
-- Goi thang scheme nay thay vi device.turn_on_vpn()/turn_off_vpn(): may nay cai
-- CA OpenVPN lan OvpnSpiderlite ben canh Shadowrocket, cong tac he thong chi bat
-- lai VPN nao dang duoc CHON LAM MAC DINH trong Settings - co the toggle nham
-- app khac, is_vpn_on() van tra true nhung Shadowrocket khong he chay. Goi thang
-- shadowrocket://connect thi luon nham dung Shadowrocket, het mo ho.
local SR_BID = "com.liguangming.Shadowrocket"

local function _sr_disconnect() app.open_url("shadowrocket://disconnect") end
local function _sr_connect()    app.open_url("shadowrocket://connect") end

function open_shadowrocket()
    app.run(SR_BID) nghi(4000)
    return app.front_bid() == SR_BID
end

-- Off/on den khi proxy len THAT SU. Van doi chieu bang device.is_vpn_on + chu
-- "proxy"/"get" tren man Shadowrocket - gio ca 2 moc deu chac chan la CUA
-- SHADOWROCKET vi chinh no vua duoc lenh connect, khong con mo ho VPN nao khac.
function reset_shadowrocket(max_lan)
    max_lan = max_lan or 5

    for lan = 1, max_lan do
        nLog("reset_shadowrocket: " .. lan .. "/" .. max_lan)
        sys.toast("Reset proxy " .. lan .. "/" .. max_lan)

        _sr_disconnect() nghi(2000)
        if findTextAndClick({"Mo"},{427, 665, 618, 796})
        or findTextAndClick({"Cho phep"},{247, 801, 429, 873})
        then sleep(2000) end
        _sr_connect()    nghi(4000)
        local on = device.is_vpn_on()
        
        if on == true then
            open_shadowrocket()
            if Check_findTextAndClick({ "proxy", "get" }, 104, 157, 293, 287) then
                nLog("reset_shadowrocket: OK sau " .. lan .. " lan")
                return true
            end
            nLog("reset_shadowrocket: VPN len nhung chua thay 'proxy'")
        else
            nLog("reset_shadowrocket: VPN chua len")
        end
        nghi(3000)
    end

    nLog("reset_shadowrocket: het " .. max_lan .. " lan, proxy khong len")
    return false
end


-- ========== CODE CHINH ==========
local SO_ACC = 0        -- 0 = chay mai; so > 0 = lam bay nhieu acc roi dung

-- 1 luot dang ky tron ven. Cac buoc con trong dung error() khi hong (KHONG dung
-- os.exit - no giet ca tien trinh, pcall khong bat duoc, vong lap chet theo).
local function mot_vong()
    capnhat_MP_NGUON()     -- dau vong, chua dam do gi -> doi list nguon o day an toan

    wipeFBClean() sleep(8000)

    open() nghi(3000)
    name() nghi(3000)
    NgaySinh()
    GioiTinh()

    local kieu, id, val = Mail_Phone()
    Passwd()
    Toidongy()
    local ok = Wait_OTP(kieu, id, val)
    nLog("REG xong: " .. tostring(kieu) .. " = " .. tostring(val))

    if ok then
        dofile("/var/mobile/Media/1ferver/lua/scripts/Xuat_cookie_EAAG.lua")
    end
    return ok
end

local vong, dat = 0, 0
while SO_ACC == 0 or vong < SO_ACC do
    -- Moi vong: check ban cap nhat truoc (ranh gioi round, chua dam do gi ca).
    -- Co ban moi -> da tai de len tung file -> nap lai code moi ngay, dung han o day.
    -- Boc pcall giong het pcall(mot_vong) ben duoi: loi mang/API bat ngo o day
    -- KHONG duoc phep giet ca tien trinh 24/7, chi bo qua cap nhat vong nay.
    local ok_cn, _, updated = pcall(capnhat_lua_files)
    if not ok_cn then
        nLog("capnhat_lua_files: loi khong bat truoc duoc -> bo qua cap nhat vong nay")
        updated = false
    end
    if updated then
        nLog("REG FB: co ban cap nhat -> nap lai code moi")
        sys.toast("Co ban cap nhat -> nap code moi")
        nghi(1500)
        -- KHONG boc pcall: os.exit() cua XXTE la soft-exit (raise duoc) -> pcall se
        -- nuot mat os.exit() cua code moi. Goi dofile truc tiep de os.exit ben trong
        -- lan len engine, script dung han o day.
        dofile("/var/mobile/Media/1ferver/lua/scripts/REG FB.lua")
        os.exit()
    end
    -- Cong tac tu xa: server tat reg (dang day update/bao tri) thi ngu roi
    -- check lai o day, chua tang vong/chua dam gi ca nen dung an toan.
    cho_reg_enabled()

    vong = vong + 1
    sys.toast("=== ACC " .. vong .. " ===")

    -- KHONG boc pcall: dat truoc pcall(mot_vong) de sys.alert+os.exit ben duoi
    -- dung han THAT SU. Neu goi ben trong mot_vong (chay qua pcall) thi os.exit
    -- se bi pcall nuot mat, script van chay tiep nham.
    if not reset_shadowrocket(10) then
        sys.alert("reset_shadowrocket: proxy khong len sau 10 lan -> dung script")
        os.exit()
    end

    local chay_ok, kq = pcall(mot_vong)
    if not chay_ok then
        nLog("VONG " .. vong .. " HONG: " .. tostring(kq))
        sys.toast("Vong " .. vong .. " hong, lam lai")
    elseif kq then
        dat = dat + 1
    end
    nLog(string.format("=== Vong %d xong | dat %d/%d ===", vong, dat, vong))
    nghi(5000)
end

nLog("HET: lam " .. vong .. " vong, dat " .. dat .. " acc")