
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

local Backup_RRS = q.Backup_RRS
local DocFile = q.DocFile
local trim = q.trim
local GhiFile_XongXoa = q.GhiFile_XongXoa

for line in (DocFile("data_aeon.txt") or ""):gmatch("[^\r\n]+") do
    if trim(line) ~= "" then dong = line end
end

local phone = dong:match("^([^_]+)")

Backup_RRS( phone , dong)

GhiFile_XongXoa("","data_aeon.txt")

sys.alert("Đã Backup XONG : "..phone.."|"..dong)
