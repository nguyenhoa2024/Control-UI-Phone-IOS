-- Lấy cookie + token EAAG .. GÁN PASSWD vào function đọc code mẫu ở 1_GO_REG_VERI_GMAIL.lua hoặc API Ở XXTOUCH.APP
-- ============================================================================
-- Xuat_cookie_EAAG.lua  (STANDALONE - XXTouch native API)
-- Doc cookie LIVE tu FB Data container -> strip core -> scrape EAAG token
-- -> GAN PASSWD (tham so truyen vao function) -> ghi ra file.
--
-- Logic cookie/EAAG port Y HET tu 1_GO_REG_VERI_GMAIL.lua (ban da chay that):
--   getLiveFBCookies() -> _stripCookieToCore() -> _scrapeEAAG()
-- KHONG dung lcurl/execute (do la AutoTouch) - o day dung http.get / lfs / io
-- theo dung moi truong XXTouch.
--
-- Output: <scripts>/cookie_token_pass.txt
--   format: uid|pass|cookie|token
-- Tra ve: (uid, passwd, core_cookie, token)
-- ============================================================================

local SCRIPTS_DIR = "/var/mobile/Media/1ferver/lua/scripts/"

-- ============================================================================
-- POST ACC len server port 9999 (code mau: download_local_up_website.lua)
-- O day la moi truong XXTouch -> dung http.post(url, timeout, headers, body)
-- (headers la table key=value), KHONG dung lcurl nhu ban AutoTouch.
-- ============================================================================
local API_HOST   = "http://192.168.4.251:9999"
local API_TOKEN  = "UGhNFJf0tDVpXo1zOE13kQRU4aacDt7ktAiVGWIWci0"
local PRODUCT_ID = 11               -- payload id (giong PRODUCT_ID ben download_local)
local PAYLOAD_TYPE = "ACCOUNT"

-- nLog: dung nLog global neu co, khong thi fallback sys.log
local function nLog(msg)
    if _G.nLog and _G.nLog ~= nLog then return _G.nLog(msg) end
    if sys and sys.log then sys.log(tostring(msg)) end
end

-- Ghi file vao scripts dir (xoa cu -> ghi moi)
local function GhiFile_XongXoa(content, name)
    local path = SCRIPTS_DIR .. name
    os.remove(path)
    local f = io.open(path, "w")
    if not f then nLog("GhiFile_XongXoa: khong mo duoc " .. path) return false end
    f:write(content or "")
    f:close()
    return true
end

-- Doc file trong scripts dir -> string (nil neu khong co)
local function DocFile(name)
    local f = io.open(SCRIPTS_DIR .. name, "r")
    if not f then return nil end
    local s = f:read("*a")
    f:close()
    return s
end

-- ============================================================================
-- BAO LIVE/DIE ve local server /data (port tu Send_LOCAL o main_2.lua).
--   - Uu tien Send_LOCAL that neu chay chung 1_GO_REG_VERI_GMAIL.lua
--     (_G.Send_LOCAL / _G.q.Send_LOCAL) -> giu dung 1 duong bao.
--   - Standalone -> tu POST JSON {"text","device"} len :3001/data.
-- ============================================================================
local DATA_HOST = "http://192.168.4.251:3001"

-- Ten may: xxtouch device.name() | XXTE elite device.get_name()
local function _device_name()
    if type(_G.get_device_name) == "function" then
        local ok, n = pcall(_G.get_device_name)
        if ok and type(n) == "string" and n ~= "" then return n end
    end
    local ok, n = pcall(function() return device.name() end)
    if ok and type(n) == "string" and n ~= "" then return n end
    ok, n = pcall(function() return device.get_name() end)
    if ok and type(n) == "string" and n ~= "" then return n end
    return ""
end

-- IP en0 cua may (giong ip_local o main_2.lua): lay ban ghi en0 cuoi cung.
local _ip_cache
local function _ip_phone()
    if _ip_cache then return _ip_cache end
    if type(_G.IP_PHONE) == "string" and _G.IP_PHONE ~= "" then
        _ip_cache = _G.IP_PHONE; return _ip_cache
    end
    local ip = "Wi-Fi is off"
    local ok, list = pcall(device.ifaddrs)
    if ok and type(list) == "table" then
        for _, v in ipairs(list) do
            if type(v) == "table" and v[1] == "en0" then ip = v[2] or ip end
        end
    end
    _ip_cache = ip
    return ip
end

-- Gui text len /data. Uu tien Send_LOCAL that (giu 1 duong bao); khong co thi
-- POST JSON standalone. Fallback CHINH dung socket.http GIONG main_2.Send_LOCAL:
-- request LAN THANG, KHONG di qua tunnel Shadowrocket (http.post native co the
-- bi nuot khi VPN bat) -> chac chan toi 192.168.4.251:3001. Neu may khong co
-- luasocket -> fallback cuoi bang http.post native.
local function _send_local(text)
    text = tostring(text)
    if type(_G.Send_LOCAL) == "function" then
        if pcall(_G.Send_LOCAL, text) then return end
    end
    if type(_G.q) == "table" and type(_G.q.Send_LOCAL) == "function" then
        if pcall(_G.q.Send_LOCAL, text) then return end
    end

    local body = json.encode({ text = text, device = _device_name() })

    -- Fallback chinh: socket.http (LAN thang, bypass VPN)
    local ok_sock, shttp = pcall(require, "socket.http")
    local ok_ltn,  ltn12 = pcall(require, "ltn12")
    if ok_sock and type(shttp) == "table" and ok_ltn and type(ltn12) == "table" then
        local resp = {}
        local ok_req, code = pcall(shttp.request, {
            url     = DATA_HOST .. "/data",
            method  = "POST",
            headers = {
                ["Content-Type"]   = "application/json",
                ["Content-Length"] = tostring(#body),
            },
            source  = ltn12.source.string(body),
            sink    = ltn12.sink.table(resp),
        })
        nLog("[Send_LOCAL] " .. text .. " | code=" .. tostring(ok_req and code or nil)
            .. " | " .. table.concat(resp))
        if ok_req and code then return end
    end

    -- Fallback cuoi: http.post native (may khong co luasocket)
    local ok_req, code, _, res = pcall(http.post, DATA_HOST .. "/data", 20,
        { ["Content-Type"] = "application/json" }, body)
    nLog("[Send_LOCAL] (native) " .. text .. " | code=" .. tostring(ok_req and code or nil)
        .. " | " .. tostring(res))
end

-- ============================================================================
-- COOKIE + EAAG (port tu 1_GO_REG_VERI_GMAIL.lua) - LIVE FB Data container
-- ============================================================================
local function _rlu32(d,p) local a,b,c,e=d:byte(p,p+3); return e*16777216+c*65536+b*256+a end
local function _rbu32(d,p) local a,b,c,e=d:byte(p,p+3); return a*16777216+b*65536+c*256+e end
local function _rcstr(d,p)
    if p<1 or p>#d then return "" end
    local e=d:find("\0",p,true)
    return e and d:sub(p,e-1) or ""
end

-- iOS /var == /private/var; thu ca 2
local FB_BASES = {
    "/var/mobile/Containers/Data/Application/",
    "/private/var/mobile/Containers/Data/Application/",
}

-- Iter wrapper: pcall giu duoc ca iterator + state (lfs.dir tra ve 2 gia tri)
local function _safe_lfs_iter(lfs, path)
    if lfs.attributes(path, "mode") ~= "directory" then return nil end
    local ok, iter, state = pcall(lfs.dir, path)
    if not ok or type(iter) ~= "function" then return nil end
    return iter, state
end

-- Tim FB Data container LIVE (Documents/AnalyticLogs + Cookies.binarycookies ton tai)
local function _findLiveFBContainer()
    local ok_lfs, lfs = pcall(require, "lfs")
    if not (ok_lfs and lfs and lfs.dir) then
        nLog("_findLiveFBContainer: khong require duoc lfs")
        return nil
    end
    for _, BASE in ipairs(FB_BASES) do
        local iter, state = _safe_lfs_iter(lfs, BASE)
        if iter then
            for dir in iter, state do
                if dir ~= "." and dir ~= ".." then
                    local meta = BASE .. dir .. "/.com.apple.mobile_container_manager.metadata.plist"
                    local f = io.open(meta, "rb")
                    if f then
                        local c = f:read("*a") or ""
                        f:close()
                        if c:find("com.facebook.Facebook", 1, true) then
                            local live   = lfs.attributes(BASE..dir.."/Documents/AnalyticLogs", "mode")
                            local ck     = BASE..dir.."/Library/Cookies/Cookies.binarycookies"
                            local ck_mod = lfs.attributes(ck, "mode")
                            if live == "directory" and ck_mod == "file" then
                                nLog("_findLiveFBContainer: " .. ck)
                                return ck, dir, BASE
                            end
                        end
                    end
                end
            end
        end
    end
    nLog("_findLiveFBContainer: khong tim thay container FB live")
    return nil
end

-- Doc Cookies.binarycookies cua FB -> cookie string ("name=value; ...")
local function getLiveFBCookies()
    local ck_path = _findLiveFBContainer()
    if not ck_path then
        nLog("getLiveFBCookies: khong tim thay container FB / Cookies.binarycookies")
        return nil
    end
    local f = io.open(ck_path, "rb")
    if not f then
        nLog("getLiveFBCookies: khong mo duoc " .. ck_path)
        return nil
    end
    local cookieData = f:read("*a")
    f:close()

    if not cookieData or cookieData:sub(1,4) ~= "cook" then
        nLog("getLiveFBCookies: file khong phai binarycookies")
        return nil
    end
    local cpos = 5
    local npages = _rbu32(cookieData, cpos); cpos = cpos + 4
    local psizes = {}
    for i = 1, npages do psizes[i] = _rbu32(cookieData, cpos); cpos = cpos + 4 end

    local fb_cookies = {}
    for pg = 1, npages do
        local ps = cpos
        local nc = _rlu32(cookieData, ps + 4)
        local offs = {}
        local op = ps + 8
        for i = 1, nc do offs[i] = _rlu32(cookieData, op); op = op + 4 end
        for i = 1, nc do
            local co = ps + offs[i]
            if co + 44 <= #cookieData then
                local domain = _rcstr(cookieData, co + _rlu32(cookieData, co + 16))
                local name   = _rcstr(cookieData, co + _rlu32(cookieData, co + 20))
                local value  = _rcstr(cookieData, co + _rlu32(cookieData, co + 28))
                if domain:find("facebook", 1, true) then
                    fb_cookies[#fb_cookies + 1] = name .. "=" .. value
                end
            end
        end
        cpos = ps + psizes[pg]
    end
    if #fb_cookies == 0 then
        nLog("getLiveFBCookies: khong co cookies Facebook")
        return nil
    end
    local cookieStr = table.concat(fb_cookies, "; ")
    nLog("getLiveFBCookies: " .. cookieStr)
    return cookieStr
end

-- Giu lai chi core cookies (c_user, xs, fr, datr, sb)
local function _stripCookieToCore(ck)
    local parts = {}
    for kv in ck:gmatch("[^;]+") do
        local k = kv:match("^%s*([^=]+)=")
        if k and (k == "c_user" or k == "xs" or k == "fr" or k == "datr" or k == "sb") then
            parts[#parts+1] = kv:match("^%s*(.-)%s*$")
        end
    end
    return table.concat(parts, ";")
end

-- Scrape EAAG tu business.facebook.com/business_locations/ bang cookie core
local function _scrapeEAAG(cookieStr)
    local code, _, body = http.get("https://business.facebook.com/business_locations/", 30, {
        ["Cookie"] = cookieStr,
        ["User-Agent"] = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15",
    })
    if code ~= 200 or not body or body == "" then
        nLog("_scrapeEAAG: HTTP " .. tostring(code))
        return nil
    end
    local t = body:match('"accessToken":"(EAAG[%w_%-]+)"')
        or body:match('"access_token":"(EAAG[%w_%-]+)"')
    if not t then
        for tok in body:gmatch('(EAAG[%w_%-]+)') do
            if #tok >= 100 and #tok <= 300 then t = tok; break end
        end
    end
    return t
end

-- ============================================================================
-- MAIN: xuat cookie + EAAG + PASSWD
--   passwd (tham so) -> uu tien 1. Neu nil:
--     2. file passwd.txt (REG FB.lua ghi ra sau khi nhap mat khau thanh cong)
--     3. global Passwd_FB (khi chay chung voi 1_GO_REG_VERI_GMAIL.lua)
--     4. cot 2 cua Data_Acc.txt  (uid|passwd)
--     5. ""
-- ============================================================================
local function _resolvePasswd(passwd)
    if passwd and passwd ~= "" then return passwd end
    local fromFile = (DocFile("passwd.txt") or ""):gsub("%s", "")
    if fromFile ~= "" then return fromFile end
    if _G.Passwd_FB and _G.Passwd_FB ~= "" then return _G.Passwd_FB end
    local acc = (DocFile("Data_Acc.txt") or ""):gsub("%s", "")
    if acc ~= "" then
        local p2 = acc:match("^[^|]*|([^|]+)")
        if p2 and p2 ~= "" then return p2 end
    end
    return ""
end

-- UID: uu tien c_user trong cookie (live), fallback cot 1 Data_Acc.txt
local function _resolveUID(core_ck)
    if core_ck then
        local u = core_ck:match("c_user=(%d+)")
        if u and u ~= "" then return u end
    end
    local acc = (DocFile("Data_Acc.txt") or ""):gsub("%s", "")
    local u1 = acc:match("^([^|]+)")
    if u1 and u1 ~= "" then return u1 end
    return ""
end

-- ============================================================================
-- CHECK LIVE (port tu checkuid o 1_GO_REG_VERI_GMAIL.lua):
--   GET graph.facebook.com/<uid>/picture?type=normal&redirect=false
--     200 + body co "scontent"/'"height"'      -> LIVE  (true)
--     rsrc.php (avatar mac dinh) / loi / !=200  -> DIE   (false)
-- Uu tien _G.checkuid neu file nay chay chung voi 1_GO_REG_VERI_GMAIL.lua
-- (dung 1 logic check duy nhat); khong co thi tu check standalone.
-- ============================================================================
local function _checkuid(uid)
    if type(_G.checkuid) == "function" then
        local ok, res = pcall(_G.checkuid, uid)
        if ok then return res == true end
    end
    uid = tostring(uid or "")
    nLog("_checkuid: uid=" .. uid)
    if uid == "" then return false end
    local ok, a, b, c = pcall(http.get,
        "https://graph.facebook.com/" .. uid .. "/picture?type=normal&redirect=false", 10)
    if not ok then return false end
    local code = type(a) == "number" and a or (type(b) == "number" and b or 0)
    local body = type(c) == "string" and c
        or (type(a) == "string" and a or (type(b) == "string" and b or ""))
    if code == 200 and body ~= "" then
        if body:find("static%.xx%.fbcdn%.net/rsrc%.php") then return false end
        if body:find('"height"') or body:find("scontent") then return true end
    end
    return false
end

-- ============================================================================
-- POST ACC len server :9999  (port tu push_payload cua download_local_up_website.lua)
-- Khac ban AutoTouch: dung http.post(url, timeout, headers_table, body) cua XXTouch.
--   data         : STRING acc dinh dang pipe (vd "uid|passwd|cookie|token")
--                  (server validate: data phai la string, KHONG phai array)
--   payload_id   : payload id tren server (default PRODUCT_ID)
--   payload_type : "ACCOUNT" (default)
-- Tra ve: ok(boolean), status(string), code(number)
--   Retry cho loi tam thoi: REQ_FAIL (khong noi duoc server), 500, 429.
--   Thoat khi 200/201 (OK/DUP) hoac 4xx khac (loi client, retry vo ich).
-- ============================================================================
function push_payload(data, payload_id, payload_type, timeout)
    payload_id   = payload_id   or PRODUCT_ID
    payload_type = payload_type or PAYLOAD_TYPE
    timeout      = timeout      or 30

    local url  = API_HOST .. "/api/external/payloads/" .. tostring(payload_id)
    local body = json.encode({ data = data, payloadType = payload_type })
    local headers = {
        ["Authorization"] = "Bearer " .. API_TOKEN,
        ["Content-Type"]  = "application/json",
    }
    nLog("[push_payload] POST " .. url .. " REQ_BODY=" .. tostring(body))

    local attempt = 0
    while true do
        attempt = attempt + 1
        local ok_req, code, _, res = pcall(http.post, url, timeout, headers, body)
        code = ok_req and code or nil

        if not code then
            nLog("[push_payload] attempt=" .. attempt .. " REQ_FAIL: "
                .. tostring(res or code) .. " -> retry")
            sys.msleep(2000)
        else
            local status
            if     code == 200 then status = "OK"
            elseif code == 201 then status = "DUP"
            elseif code == 401 then status = "UNAUTHORIZED"
            elseif code == 404 then status = "NOT_FOUND"
            elseif code == 429 then status = "RATE_LIMITED"
            elseif code == 500 then status = "INTERNAL_ERROR"
            elseif code == 400 then
                if type(res) == "string" and res:find("INVALID_JSON", 1, true) then
                    status = "INVALID_JSON"
                else
                    status = "VALIDATION_ERROR"
                end
            else
                status = "HTTP_" .. tostring(code)
            end

            if status == "INTERNAL_ERROR" or status == "RATE_LIMITED" then
                nLog("[push_payload] attempt=" .. attempt .. " " .. status
                    .. " code=" .. tostring(code) .. " body=" .. tostring(res) .. " -> retry")
                sys.msleep(5000)
            else
                local ok = (status == "OK" or status == "DUP")
                nLog("[push_payload] " .. status .. " code=" .. tostring(code)
                    .. (ok and "" or (" body=" .. tostring(res))))
                return ok, status, code
            end
        end
    end
end

-- GAN PASSWD vao function: passwd truyen thang vao day.
-- Xuat format: uid|pass|cookie|token
function xuat_cookie_EAAG(passwd)
    passwd = _resolvePasswd(passwd)
    nLog("xuat_cookie_EAAG: passwd=" .. tostring(passwd))

    local raw_cookie = getLiveFBCookies()
    if not raw_cookie or raw_cookie == "" then
        nLog("xuat_cookie_EAAG: khong co cookie")
        return nil, passwd, nil, nil
    end
    raw_cookie = raw_cookie:gsub("%s", "")
    local core_ck = _stripCookieToCore(raw_cookie)
    local uid = _resolveUID(core_ck)
    nLog("xuat_cookie_EAAG: uid=" .. uid .. " core cookie len=" .. #core_ck)

    -- ========================================================================
    -- CHECK LIVE + BAO LIVE/DIE qua Send_LOCAL.
    -- Chay NGAY khi co uid + c_user, TRUOC va DOC LAP voi scrape EAAG token.
    -- Ban truoc: scrape token fail -> return som -> MAT luon bao LIVE/DIE
    -- (business.facebook.com hay fail). Gio tach ra nen LUON co bao.
    -- ========================================================================
    local is_live = false
    if core_ck:find("c_user") then
        local IP_PHONE = _ip_phone()
        is_live = _checkuid(uid)
        if is_live then
            nLog("xuat_cookie_EAAG: uid=" .. uid .. " LIVE")
            _send_local("Account LIVE: " .. IP_PHONE .. ":" .. uid)
        else
            nLog("xuat_cookie_EAAG: uid=" .. uid .. " DIE")
            _send_local("Account DIE: " .. IP_PHONE .. ": " .. uid)
        end
    else
        nLog("xuat_cookie_EAAG: cookie khong co c_user -> bo qua check live/push")
    end

    -- Scrape EAAG token (co the fail -> van ghi file + van push neu LIVE)
    local token = _scrapeEAAG(core_ck)
    local line
    if not token or token == "" then
        nLog("xuat_cookie_EAAG: WARN khong lay duoc EAAG token -> ghi uid|pass|cookie|<rong>")
        token = nil
        line = uid .. "|" .. passwd .. "|" .. core_ck .. "|"
    else
        nLog("xuat_cookie_EAAG: token=" .. token:sub(1, 30) .. "...")
        line = uid .. "|" .. passwd .. "|" .. core_ck .. "|" .. token
    end
    GhiFile_XongXoa(line, "cookie_token_pass.txt")
    nLog("xuat_cookie_EAAG: ghi cookie_token_pass.txt (co_token=" .. tostring(token ~= nil) .. ")")

    -- Push len server :9999 CHI khi acc con LIVE (da check + bao o tren).
    -- Server yeu cau data la STRING -> gui thang chuoi pipe `line`.
    if is_live then
        nLog("xuat_cookie_EAAG: LIVE -> push_payload")
        local ok, status = push_payload(line)
        nLog("xuat_cookie_EAAG: push_payload -> ok=" .. tostring(ok) .. " status=" .. tostring(status))
    else
        nLog("xuat_cookie_EAAG: DIE / khong c_user -> BO QUA push_payload")
    end
    sys.toast(line)
    return uid, passwd, core_ck, token
end

---------- CHAY ----------
-- De trong -> tu resolve (passwd.txt / Passwd_FB global / Data_Acc.txt).
xuat_cookie_EAAG()
