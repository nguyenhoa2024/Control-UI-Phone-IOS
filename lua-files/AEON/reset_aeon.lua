--[[ ===========================================================================
  reset_aeon.lua - dua app AEON ve lai man hinh captcha de test tiep.

  Sau khi giai xong mot captcha, nut 送信 bi khoa: khong goi them duoc captcha
  nao nua. Phai dong app, mo lai, di lai tu dau va nhap mot so khac.

  Toa do VA cac moc mau lay tu AEON_PHONEJP.lua co san tren may.

  Bam mu theo toa do KHONG an: man hinh chua ve xong thi cu tap dung cho do lai
  roi trung link "dieu khoan" va bat Safari len. Phai cho DUNG MAU o dung diem
  roi moi bam - dung cach script goc lam.

  So dien thoai la SO AO sinh ngau nhien theo dinh dang JP (070/080/090 + 8 chu
  so). Captcha hien ra TRUOC khi SMS that duoc gui di, nen khong can thue so
  that va khong ton dong nao.
=========================================================================== ]]

local BID  = "jp.aeonretail.aeon-kidsrepublic"
local ROOT = "/var/mobile/Media/1ferver/lua/scripts/"

-- Ghi THEM (append) tung dong, khong giu ca lich su trong RAM roi rewrite lai
-- TOAN BO file moi dong nhu ban cu (O(n^2) theo so dong, ton CPU + RAM).
-- Xoa trang file 1 lan luc nap - ban cu tu lam viec nay vi `steps` bat dau
-- rong nen lan ghi dau tien de cong = ghi de sach.
local LOG_PATH_RESET = ROOT .. "duel_reset_log.txt"
file.writes(LOG_PATH_RESET, "")
local function note(s)
    local ok, f = pcall(io.open, LOG_PATH_RESET, "a")
    if ok and f then
        pcall(function() f:write(tostring(s), "\n") end)
        pcall(function() f:close() end)
    end
end

--- Tach 0xRRGGBB thanh 3 kenh. Dung phep chia chu khong dung >> va &: toan tu
--- bit chi co tu Lua 5.3, con phep chia thi ban nao cung chay.
local function rgb(c)
    local r = math.floor(c / 65536) % 256
    local g = math.floor(c / 256) % 256
    return r, g, c % 256
end

local function near(a, b, tol)
    local ar, ag, ab = rgb(a)
    local br, bg, bb = rgb(b)
    return math.abs(ar - br) <= tol and math.abs(ag - bg) <= tol
       and math.abs(ab - bb) <= tol
end

--- Cho den khi diem (x,y) mang mau want. Tra ve true khi thay, false neu het gio.
local function wait_color(x, y, want, secs)
    local tries = math.floor((secs or 20) * 1000 / 400)
    for _ = 1, tries do
        local ok, c = pcall(screen.get_color, x, y)
        if ok and type(c) == "number" and near(c, want, 24) then return true end
        sys.msleep(400)
    end
    return false
end

local function swipe_up()
    touch.on(375, 900)
    for y = 900, 400, -50 do
        touch.move(375, y)
        sys.msleep(16)
    end
    touch.off(375, 400)
    sys.msleep(700)
end

app.close(BID)
sys.msleep(2500)

-- Xoa du lieu app DUNG MOT LAN o day, khi app da dong va truoc khi mo lai.
-- Khong bao gio lam viec nay trong luc dang giai captcha: no se cuon phang ca
-- phien dang do.
--
-- Ly do xoa: cookie cua reCAPTCHA nam trong container cua app, va reset kieu cu
-- (dong roi mo lai) khong dong toi chung - nen suot ca ngay Google van nhin
-- thay dung mot client, mang theo lich su cua hang tram lan tra loi hong.
-- Mo lai voi cookie sach thi no bat dau lai tu dau.
--
-- Thao tac nay xoa du lieu that: app se dang xuat va mat trang thai da luu.
-- Nguoi dung da yeu cau ro va biet dieu do.
do
    -- Thu tu tham so la (url, timeout, HEADERS, BODY). Dat body truoc headers
    -- van tra ve HTTP 200 nen nhin qua tuong chay - nhung than phan hoi la
    -- {"message":"Argument error","code":8} va KHONG XOA GI CA. Phai doc than
    -- phan hoi moi biet, ma dung ma HTTP.
    local ok, code, headers, body = pcall(
        http.post, "http://127.0.0.1:46952/clear_app_data", 5000,
        { ["Content-Type"] = "application/json" },
        '{"bid":"' .. BID .. '"}')
    local reply = tostring(body or headers or code)
    local cleared = ok and reply:find('"code":0', 1, true) ~= nil
    note("clear_app_data: " .. (cleared and "DA XOA" or "THAT BAI")
         .. " | " .. reply:sub(1, 80))
end
sys.msleep(1200)

app.run(BID)
-- Khoi dong nguoi co the mat hon 9 giay: bat gap man hinh splash thi moc mau
-- dau tien khong bao gio thay, va ca quy trinh reset dung im.
sys.msleep(14000)
note("app relaunched")

--- App doi khi khong noi duoc voi server cua chinh no va bat hop thoai
--- "サーバに繋がりにくい... (code: -1000)" voi nut リトライ (thu lai). Gap thi bam
--- nut do va cho tiep, thay vi bo cuoc va bao "khong thay nut dang nhap".
local function dismiss_error()
    local shot = screen.image()
    local text = shot:apple_ocr()
    shot:destroy()
    local t = tostring(text):lower()
    if t:find("リトライ", 1, true) or t:find("code: -1000", 1, true) then
        note("app bao loi ket noi, bam thu lai")
        touch.tap(375, 800)      -- nut リトライ giua hop thoai
        sys.msleep(6000)
        return true
    end
    return false
end

if not wait_color(608, 607, 0xd14007, 30) then
    if dismiss_error() then
        wait_color(608, 607, 0xd14007, 40)
    end
end
if not wait_color(608, 607, 0xd14007, 10) then
    note("FAIL: login button never appeared")
    return
end
touch.tap(608, 607)
sys.msleep(3000)
note("tapped login")

if not wait_color(556, 623, 0xe7f6cc, 40) then
    note("FAIL: terms screen never appeared")
    return
end

-- Cuon HET xuong roi moi bam. Cuon co dinh 3 lan thi co lan dung sai cho, va
-- o tick khong nam duoi ngon tay - bam hut, nut "next" van xam, ket o day.
for _ = 1, 6 do swipe_up() end
sys.msleep(800)

-- O tick nam ngay tren nut "next". Bam roi CHO nut het xam moi di tiep:
-- nut con xam nghia la chua tick duoc.
local NEXT_X, NEXT_Y = 376, 786
local DISABLED = 0xe0e0e0
for attempt = 1, 4 do
    touch.tap(96, 676)
    sys.msleep(1500)
    local ok, c = pcall(screen.get_color, NEXT_X, NEXT_Y)
    if ok and type(c) == "number" and not near(c, DISABLED, 18) then
        note("ticked the box on attempt " .. attempt)
        break
    end
    if attempt == 4 then
        note("FAIL: could not tick the terms box")
        return
    end
    swipe_up()
end

touch.tap(NEXT_X, NEXT_Y)
sys.msleep(5000)
note("accepted terms")

if not wait_color(540, 604, 0xe7f7cc, 40) then
    note("FAIL: phone screen never appeared")
    return
end
touch.tap(126, 819)     -- o nhap so dien thoai
sys.msleep(1200)

math.randomseed(sys.time())
local heads = { "070", "080", "090" }
local phone = heads[math.random(1, 3)]
for _ = 1, 8 do phone = phone .. tostring(math.random(0, 9)) end
sys.input_text(phone)
sys.msleep(2500)
note("typed virtual number " .. phone)

touch.tap(537, 444)     -- 送信
sys.msleep(5000)
note("sent - captcha should be up")
