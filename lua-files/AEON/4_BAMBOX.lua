-- BAMBOX 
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


-- xử lý kéo nhanh xuống cuối trang có thể test code kéo trực tiếp trên phone 192.168.2.225
-- KEO giong swipe_up() trong reset_aeon.lua (touch.on/touch.move/touch.off goi thang, da
-- chay that tren may), nhung lap NHIEU LAN HON (10 thay vi 6) de chac chan xuong toi cuoi trang.
local function keo_cuoi_trang(times)
    times = times or 10
    for _ = 1, times do
        touch.on(375, 1150)
        for y = 1150, 300, -50 do
            touch.move(375, y)
            sys.msleep(16)
        end
        touch.off(375, 300)
        sys.msleep(700)
    end
end

-- FUNC RIENG: KEO ghi lai tu XXTouch recorder (record gesture that) - phat lai dung 1 lan
-- vuot ngon tay thuc te (touch.on/move/off co timestamp + luc nhan tung diem), muot hon
-- code tu viet vi la chuyen dong tay that. times: so lan phat lai lien tiep (mac dinh 1).
local function keo_da_ghi(times)
    times = times or 1
    local old_init_orien = screen.init(0)

    local actions = {}
    local function RA(ms, action, ...)
        actions[#actions + 1] = { ms, action, ... }
    end
    RA(742, touch.on, 6, 289, 1174, 0, 166.278)
    RA(775, touch.move, 6, 286, 1144, 0, 164.778)
    RA(792, touch.move, 6, 286, 1100, 0, 166.674)
    RA(809, touch.move, 6, 284, 1014, 0, 169.261)
    RA(826, touch.move, 6, 277, 918, 0, 170.848)
    RA(843, touch.move, 6, 262, 803, 0, 175.424)
    RA(859, touch.move, 6, 244, 703, 0, 177.715)
    RA(876, touch.move, 6, 223, 604, 0, 1.32385)
    RA(892, touch.move, 6, 203, 505, 0, 4.29565)
    RA(909, touch.move, 6, 183, 414, 0, 6.29517)
    RA(926, touch.move, 6, 167, 340, 0, 9.44275)
    RA(943, touch.move, 6, 158, 290, 0, 10.5963)
    RA(959, touch.move, 6, 150, 252, 0, 12.9749)
    RA(976, touch.move, 6, 144, 221, 0, 13.6395)
    RA(992, touch.move, 6, 140, 197, 0, 14.5898)
    RA(1009, touch.move, 6, 137, 181, 0, 15.4248)
    RA(1026, touch.move, 6, 134, 170, 0, 15.304)
    RA(1042, touch.move, 6, 131, 164, 0, 15.3314)
    RA(1059, touch.move, 6, 129, 159, 0, 15.8862)
    RA(1076, touch.move, 6, 127, 156, 0, 15.9796)
    RA(1092, touch.move, 6, 125, 153, 0, 16.0291)
    RA(1109, touch.move, 6, 123, 151, 0, 16.1444)
    RA(1126, touch.move, 6, 123, 150, 0, 16.5674)
    RA(1142, touch.move, 6, 122, 148, 0, 17.0508)
    RA(1159, touch.move, 6, 122, 147, 0, 17.2925)
    RA(1175, touch.move, 6, 122, 146, 0, 17.6001)
    RA(1192, touch.move, 6, 122, 145, 0, 17.5671)
    RA(1209, touch.move, 6, 121, 145, 0, 17.7374)
    RA(1242, touch.move, 6, 121, 143, 0, 18.9459)
    RA(1259, touch.off, 6, 117, 139, 0, 18.9459)

    local clock_ms = get_elapsed_ms or sys.mtime
    local function play_once()
        local start_time_ms = clock_ms()
        local function wait(target)
            while true do
                local distance = target - (clock_ms() - start_time_ms)
                if distance <= 0 then break end
                if distance > 1100 then
                    sys.msleep(1000)
                elseif distance > 100 then
                    sys.msleep(distance - 10)
                else
                    sys.msleep(1)
                end
            end
        end
        for _, l in ipairs(actions) do
            wait(l[1])
            local op = l[2]
            if type(op) == 'function' then op(table.unpack(l, 3)) end
        end
    end

    for _ = 1, times do play_once() end
    screen.init(old_init_orien)
end

-- FUNC RIENG: KEO ghi lai tu XXTouch recorder (record gesture that) - phat lai dung 1 lan
-- vuot ngon tay thuc te (touch.on/move/off co timestamp + luc nhan tung diem).
-- times: so lan phat lai lien tiep (mac dinh 1).
local function keo_chon_1(times)
    times = times or 1
    local old_init_orien = screen.init(0)

    local actions = {}
    local function RA(ms, action, ...)
        actions[#actions + 1] = { ms, action, ... }
    end
    RA(591, touch.on, 3, 364, 1135, 0, 90)
    RA(674, touch.move, 3, 362, 1104, 0, 177.039)
    RA(691, touch.move, 3, 362, 1085, 0, 173.721)
    RA(707, touch.move, 3, 362, 1059, 0, 90)
    RA(724, touch.move, 3, 363, 1026, 0, 90)
    RA(741, touch.move, 3, 367, 993, 0, 176.083)
    RA(758, touch.move, 3, 372, 957, 0, 90)
    RA(774, touch.move, 3, 379, 918, 0, 90)
    RA(791, touch.move, 3, 386, 881, 0, 90)
    RA(808, touch.move, 3, 393, 847, 0, 168.08)
    RA(824, touch.move, 3, 397, 820, 0, 168.245)
    RA(841, touch.move, 3, 402, 786, 0, 169.673)
    RA(857, touch.move, 3, 407, 762, 0, 167.509)
    RA(874, touch.move, 3, 411, 738, 0, 168.761)
    RA(891, touch.move, 3, 415, 722, 0, 168.745)
    RA(908, touch.move, 3, 417, 709, 0, 90)
    RA(924, touch.move, 3, 420, 695, 0, 90)
    RA(941, touch.move, 3, 422, 685, 0, 90)
    RA(957, touch.move, 3, 423, 677, 0, 90)
    RA(974, touch.move, 3, 424, 672, 0, 165.696)
    RA(991, touch.move, 3, 425, 669, 0, 167.239)
    RA(1008, touch.move, 3, 425, 666, 0, 167.41)
    RA(1024, touch.move, 3, 425, 665, 0, 166.042)
    RA(1040, touch.move, 3, 426, 665, 0, 166.388)
    RA(1240, touch.off, 3, 430, 662, 0, 90)

    local clock_ms = get_elapsed_ms or sys.mtime
    local function play_once()
        local start_time_ms = clock_ms()
        local function wait(target)
            while true do
                local distance = target - (clock_ms() - start_time_ms)
                if distance <= 0 then break end
                if distance > 1100 then
                    sys.msleep(1000)
                elseif distance > 100 then
                    sys.msleep(distance - 10)
                else
                    sys.msleep(1)
                end
            end
        end
        for _, l in ipairs(actions) do
            wait(l[1])
            local op = l[2]
            if type(op) == 'function' then op(table.unpack(l, 3)) end
        end
    end

    for _ = 1, times do play_once() end
    screen.init(old_init_orien)
end

-- FUNC RIENG: KEO ghi lai tu XXTouch recorder (record gesture that) - phat lai dung 1 lan
-- vuot ngon tay thuc te (touch.on/move/off co timestamp + luc nhan tung diem).
-- times: so lan phat lai lien tiep (mac dinh 1).
local function keo_chon_2(times)
    times = times or 1
    local old_init_orien = screen.init(0)

    local actions = {}
    local function RA(ms, action, ...)
        actions[#actions + 1] = { ms, action, ... }
    end
    RA(610, touch.on, 2, 373, 1108, 0, 15.3589)
    RA(660, touch.move, 2, 364, 1057, 0, 90)
    RA(676, touch.move, 2, 370, 951, 0, 90)
    RA(693, touch.move, 2, 397, 793, 0, 88.363)
    RA(710, touch.move, 2, 447, 626, 0, 90)
    RA(726, touch.off, 2, 451, 622, 0, 90)

    local clock_ms = get_elapsed_ms or sys.mtime
    local function play_once()
        local start_time_ms = clock_ms()
        local function wait(target)
            while true do
                local distance = target - (clock_ms() - start_time_ms)
                if distance <= 0 then break end
                if distance > 1100 then
                    sys.msleep(1000)
                elseif distance > 100 then
                    sys.msleep(distance - 10)
                else
                    sys.msleep(1)
                end
            end
        end
        for _, l in ipairs(actions) do
            wait(l[1])
            local op = l[2]
            if type(op) == 'function' then op(table.unpack(l, 3)) end
        end
    end

    for _ = 1, times do play_once() end
    screen.init(old_init_orien)
end

waitcolorText(229, 154, 0xe77a07, 31, 1, "Click sang Chọn BOX") sleep(1000)
if colorgiong({229, 154, 0xe77a07}) then
    touch.tap(229, 154) 
    sleep(2000)
else
    sys.alert("Chưa thấy mục click Chọn BOX") 
    os.exit()
end

waitcolorText(182, 229, 0xe0c722, 61, 1, "Màu vàng của BOX") sleep(1000)
if colorgiong({182, 229, 0xe0c722}) then
    touch.tap(191, 444)
    sleep(2000)
end

waitcolorText(400, 947, 0xe0c722, 121, 1, "Màu vàng trang 1") sleep(1000)
keo_cuoi_trang(8)
sleep(3000)
if findTextAndClick("から", 377, 839, 629, 1222) then
    sleep(2000)
end

waitcolorText(172, 1303, 0xcd0000, 121, 1, "Trang 2 thao tác bấm BOX") sleep(1000)
if colorgiong({172, 1303, 0xcd0000}) then -- Thao tác bấm BOX
    -- keoxuong theo lượt tìm 
    keo_da_ghi(4)
    sleep(2000)
    if findTextAndClick("1BOX",35, 242, 267, 627) then -- chọn box
        sleep(1500)
    end
    if findTextAndClick("確認し", 41, 682, 291, 999) then -- dấu O
        sleep(1500)
    end
    keo_da_ghi(1)
    sleep(2000)
    if findTextAndClick("を選択", 12, 226, 307, 480) then -- chọn 1
        sleep(2000)
        keo_chon_1()
        sleep(1000)
        findTextAndClick("神奈川県", 58, 850, 289, 1264)
        sleep(2000)
    end
    if findTextAndClick("名を選択", 28, 423, 233, 659) then -- chọn 2
        sleep(3000)
        ---keo_chon_2()
        --sleep(1000)
        --findTextAndClick("イオン大和店", 71, 681, 418, 1055)

        if not findTextAndClick("イオン大和店", 97, 671, 434, 1236) then
            sys.alert("Không có tiệm") os.exit()
        end
        sleep(2000)
    end
    keo_cuoi_trang(4)
    sleep(2000)
    waitcolorText(117, 765, 0x218b49, 21, 1, "Clauflare OK")
    if colorkhac({117, 765, 0x218b49}) then -- không có xanh Clauflare
       touch.tap(119, 779)
       sleep(5000)
       waitcolorText(117, 765, 0x218b49, 21, 1, "Clauflare OK 2")
    end
    if colorgiong({117, 765, 0x218b49}) then
        touch.tap(133, 622) sleep(2000) -- Tích chọn
        touch.tap(607, 1002) sleep(4000) -- NEXT Đỏ 
        waitcolorText(300, 1157, 0x000000, 31, 1, "ID BẤM OK") sleep(1000)
        keo_cuoi_trang(1)
        sleep(3000)
        if findTextAndClick("募する", 367, 772, 651, 1091) then
            sleep(2000)
            waitcolorText(501, 425, 0xe0c622, 21, 1, "Bấm XONG OK") sleep(1000)
            if colorgiong({501, 425, 0xe0c622}) then
                -- lấy data ở data_aeon.txt ra xử lý chuỗi có dấu _ data 1 là phone all là ghi chú
                local dong = ""
                for line in (DocFile("data_aeon.txt") or ""):gmatch("[^\r\n]+") do
                    if trim(line) ~= "" then dong = line end
                end
                local phone = dong:match("^([^_]+)") or ""
                --Backup_RRS( phone , dong)
                sleep(2000)
                sys.alert("Đã BẤM XONG : "..phone.."|"..dong)
            end
        else
            sys.alert("Chưa thấy \"募する\" - Dừng tools")
            os.exit()
        end
    end
end