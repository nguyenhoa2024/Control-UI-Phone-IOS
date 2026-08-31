--[[ ===========================================================================
  captcha_solver.lua - XXTouch Elite (MKTouch)

  Tu chup man hinh -> doc de bai bang OCR -> gui anh len Vision CAPTCHA Server
  -> nhan ve toa do o can bam -> bam tren may -> bam VERIFY -> kiem tra.
  Lap lai cho den khi captcha bien mat (giai thanh cong).

  May test : iPhone SE 2 (750 x 1334), iOS 16.3.1
  Server   : http://192.168.4.251:10101

  Server tu do kich thuoc luoi (3x3 hay 4x4) va vi tri luoi, nen script gui
  grid_rows = 0 / grid_columns = 0 nghia la "server tu tinh".
  Toa do trong ket qua la pixel cua chinh anh da gui, ma anh la nguyen man
  hinh -> bam thang center.x / center.y, khong phai quy doi gi them.
=========================================================================== ]]

-- Lay DEVICE_ID tu dia chi IP LAN cua may (khong hardcode nua, moi may tu co 1 ID
-- rieng). device.ifaddrs() la API native XXTouch, lay ban ghi en0 cuoi cung (giong
-- m.ip_local() trong main_2.lua). Vd IP "192.168.2.225" -> "iphone_se_192_168_2_225".
--- Dinh danh may, uu tien thu ON DINH nhat.
---
--- Truoc day lay theo IP en0. Ba van de do trong thuc te:
---   * DHCP cap IP khac thi may thanh mot thiet bi MOI tren server, mat sach
---     lich su dang ky va thong ke cua no.
---   * Roi mang, hoac dang chay qua VPN khong co en0, thi ip = "unknown" va
---     MOI may nhu vay dung CHUNG mot id - hai may ghi de so lieu cua nhau.
---   * Ten cung "iphone_se_" trong khi may co the khong phai SE.
---
--- So may khong doi theo mang, khong trung giua hai may. IP chi con la duong
--- lui khi khong doc duoc so may.
local function get_device_id()
    local function sach(v)
        -- Ngoac don la co y: gsub tra VE HAI gia tri, khong boc thi ban thu hai
        -- (so lan thay) lot ra ngoai va lam hong chuoi noi.
        return (tostring(v):gsub("[^%w]", "_"))
    end

    local ok, sn = pcall(device.serial_number)
    if ok and type(sn) == "string" and sn ~= "" then
        return "iphone_" .. sach(sn)
    end

    local ip
    local ok2, list = pcall(device.ifaddrs)
    if ok2 and type(list) == "table" then
        for _, v in ipairs(list) do
            if type(v) == "table" and v[1] == "en0" and v[2] then
                ip = v[2]
            end
        end
    end
    if ip then return "iphone_" .. sach(ip) end

    return "iphone_khong_ro"
end

local CFG = {
    SERVER      = "http://192.168.4.251:10101",
    -- Phai khop MASTER_API_KEY trong .env cua server. Khoa cu la
    -- "test-key-123", mot gia tri nam san trong kho code - server gio
    -- TU CHOI KHOI DONG neu dung khoa mau ma khong chi lang nghe loopback.
    -- Bo giai chi dung khoa nay de DANG KY thiet bi; dang ky xong no dung
    -- khoa rieng cua may.
    MASTER_KEY  = "vsk_AfSHWCCOzR79Lqb6aqaI_3A4dsunyvFGp3YM1CLMsPk",
    DEVICE_ID   = get_device_id(),

    MAX_ROUNDS  = 50,     -- so lan thu toi da roi dung han
    -- Cho captcha hien ra roi moi lam, thay vi thoat ngay khi chua thay gi.
    -- Bat cai nay len la chay script truoc, mo captcha sau cung duoc.
    WAIT_FOR_CAPTCHA = true,
    WAIT_MAX    = 180000, -- ms cho toi da captcha xuat hien
    WAIT_EVERY  = 1500,   -- ms giua 2 lan ngo xem captcha da hien chua

    -- Khong thay captcha thi tu bam nut tren trang de goi no ra, khoi phai
    -- ngoi mo tay. Toa do la nut 送信 cua trang dang test.
    -- LUU Y: bam nut do la GUI SMS THAT, moi lan deu ton tien. TRIGGER_MAX
    -- gioi han so lan de mot dem chay khong het sach tin nhan.
    AUTO_TRIGGER = true,
    TRIGGER_X   = 550,
    TRIGGER_Y   = 434,
    TRIGGER_AFTER = 9000,  -- ms khong thay captcha thi bam
    TRIGGER_MAX = 25,      -- so lan bam toi da cho ca phien
    -- Quy trinh mo lai app + nhap so ao, dung khi nut 送信 da bi khoa.
    RESET_SCRIPT = "/var/mobile/Media/1ferver/lua/scripts/reset_aeon.lua",
    -- So lan bi bac lien tiep truoc khi xin bo giai ngoai giup. Dat rat cao
    -- nghia la KHONG BAO GIO xin - server tu giai het. Server cung da tat
    -- duong nay (OMO_ENABLED=false), day chi la chot thu hai.
    TEACHER_AFTER_FAILS = 9999,

    -- Giai xong thi goi de moi, chay lien tuc de gom du lieu that.
    SOAK        = true,
    SOAK_SOLVES = 25,      -- dung lai sau bao nhieu lan giai thanh cong

    -- Nghi sau khi bi tu choi. Nguoi ta doc dong bao loi roi moi nhin lai bang
    -- moi; nop tiep sau 0.6 giay thi chi co may moi lam duoc.
    AFTER_REJECT_MIN = 3000,
    AFTER_REJECT_MAX = 8000,
    -- Nghi sau khi ca mot phien that bai. 237 lan nop trong vai gio tren cung
    -- mot may va mot IP la nhip khong nguoi nao co, va gan nhu chac chan da lam
    -- hong diem uy tin cua phien - 234 trong so do bi tu choi, ke ca nhung bang
    -- da xem bang mat va xac nhan tra loi DUNG.
    AFTER_SESSION_MIN = 20000,
    AFTER_SESSION_MAX = 60000,
    HTTP_TIMEOUT = 30,    -- giay (XXTouch tinh bang GIAY, khong phai ms)
    POLL_EVERY  = 300,    -- ms giua 2 lan hoi ket qua
    POLL_MAX    = 30000,  -- ms cho toi da 1 task

    -- NHIP THAO TAC - DA TRA LAI MUC CU sau khi do duoc cai gia cua viec cat.
    --
    -- Toi cat mot nua vi so thue chi song 10 phut, va vi nghi loi ich cua nhip
    -- nay "chua bao gio duoc chung minh". Do lai bang thuoc do DUNG (captcha
    -- BIEN MAT, khong phai "bam VERIFY ma khong thay bao loi") thi ro:
    --
    --     nhip day du : 3/29 cum = 10%
    --     nhip cat doi: 0/89 cum =  0%
    --
    -- 0 tren 89 cum. Neu ty le that van la 10% thi xac suat truot 89 lan lien
    -- tiep la 0.008% - tuc khong phai xui, ma la hong that.
    --
    -- Bai hoc: "chua chung minh duoc loi ich" KHONG dong nghia voi "khong co
    -- loi ich". Toi da doc no theo huong thu hai va cat mat mot thu dang chay.
    --
    -- Ghi chu goc, van dung: do tren 55 vong that, cach lam cu la
    -- Ghi chu goc, van dung: do tren 55 vong that, cach lam cu la
    -- cach lam cu la: 52% cu bam xay ra CUNG MOT GIAY voi cu truoc, trung vi
    -- khoang cach giua hai cu bam la 0.0 giay, va tu cu bam dau den luc nop chi
    -- 2 giay. Mot nguoi nhin 9 buc anh pho xa mat 5-15 giay va bam khong deu.
    --
    -- Dieu nay giai thich cai kho hieu nhat: nhieu bang da duoc XEM BANG MAT va
    -- xac nhan tra loi DUNG (crosswalks [1,2,5], taxi 7 o, den giao thong 5 o)
    -- ma reCAPTCHA van bao "Please try again". Nghien cuu Breaking-reCAPTCHAv2
    -- (COMPSAC 2024) noi thang rang reCAPTCHAv2 dua rat nhieu vao cookie, lich
    -- su va HANH VI, khong chi vao dap an.
    TAP_GAP_MIN = 450,    -- ms nghi giua 2 cu bam o
    TAP_GAP_MAX = 1500,
    -- Thinh thoang nguoi ta khung lai mot chut truoc khi bam o tiep theo.
    HESITATE_CHANCE = 25,     -- phan tram
    HESITATE_MIN = 700,
    HESITATE_MAX = 2200,
    -- Nhin bang truoc khi bam o dau tien. Cong them theo so o phai tim.
    LOOK_MIN = 1600,
    LOOK_MAX = 3600,
    LOOK_PER_CELL = 260,
    -- Ngung mot nhip truoc khi bam VERIFY/NEXT, nhu khi ra soat lai.
    BEFORE_SUBMIT_MIN = 900,
    BEFORE_SUBMIT_MAX = 2300,
    -- Ngon tay cham va nhac len, khong phai cham tuc thoi 0ms.
    TOUCH_HOLD_MIN = 55,
    TOUCH_HOLD_MAX = 145,
    AFTER_TAPS  = 700,    -- ms cho anh moi hien ra truoc khi bam VERIFY
    -- 2600 -> 1600: day la cho reCAPTCHA phan hoi sau khi bam nut, va do tren
    -- log that thi phan hoi ve trong khoang 3-5 giay tinh ca thoi gian doc OCR
    -- ngay sau do. Cho du 1.6s roi doc, doc chua thay thi vong ngoai van doc
    -- lai o vong sau - khong mat gi. Moi vong tiet kiem 1 giay, ma mot cum can
    -- vai vong, trong khi so thue chi song 600 giay.
    AFTER_VERIFY = 2600,  -- ms cho server captcha tra loi

    -- Loai "reload" (3x3, bam o nao thi o do doi anh moi): phai bam nhieu luot
    -- cho den khi khong con anh nao khop nua roi moi VERIFY.
    RELOAD_MAX_PASSES = 6,

    -- Gap bang RELOAD thi bam doi bang thay vi giai. Do tren 356 vong da duoc
    -- reCAPTCHA cham:
    --
    --     bang RELOAD    (59% so vong)   8/211 = 4% cum qua
    --     bang lien mach (41%)          13/145 = 9% cum qua
    --
    -- Va trong 136 vong hong vi "chon thieu", 100% la bang reload: server doc
    -- het anh khop nen nop, ma thuc ra van con. Bang reload la chin buc anh doc
    -- lap thay lien tuc - detector doc kem han, va moi luot lai la mot co hoi
    -- moi de bo sot.
    --
    -- DA THU VA TAT. Y tuong la bam doi bang cho den khi ra bang lien mach,
    -- vi bang do dat 9% con reload chi 4%. Nhung do that thi KHONG TRANH DUOC:
    -- voi tran 10 lan doi bang, van con 20 bang reload phai giai, va ty le
    -- khong khac gi (1/11 cum). reCAPTCHA cu tra ve reload lien tuc, nen viec
    -- doi bang chi ton them thoi gian - ma thoi gian thi co han 600 giay.
    --
    -- Giu lai code va cong tac de khoi phai viet lai neu sau nay muon thu voi
    -- tran cao hon hoac dieu kien khac.
    TRANH_RELOAD = false,
    TRANH_RELOAD_MAX = 10,

    -- So bang lien tiep duoc phep bo qua bang cach bam reload khi server khong
    -- doc ra o nao. Het han muc nay thi danh nop, de khong reload vo tan.
    EMPTY_RELOAD_MAX = 4,

    -- Ty le o toi da mot tile classifier duoc phep nhan truoc khi bi coi la
    -- doan bua. 1/3 bang: 4x4 thi qua 5 o, 3x3 thi qua 3 o.
    TILE_CLAIM_MAX = 0.34,

    -- Do tin toi thieu cua MOI o duoc chon thi bang do moi dang tra loi.
    -- reCAPTCHA cham theo CUM: chi can mot bang sai la ca cum dut, nen mot bang
    -- ma minh khong chac thi doi bang khac con hon tra loi lieu. Reload thi
    -- mien phi va khong tinh la sai.
    --
    -- Do tren 173 vong that: san 0.60 lam 25% bang bi doi, van con 129 bang de
    -- tra loi. 71% cu bam hien o tren 0.70 nen phan lon bang khong bi anh huong.
    -- Dat bang DUNG bar cua server (VISION_BOX_CONFIDENCE = 0.45), khong phai
    -- mot con so thu hai tu dat ra. Moi o server tra ve deu da qua bar do roi,
    -- TRU nhung o den tu tang cuu vot - chung tra ve duoi 0.45. Nen nguong nay
    -- chi loai dung mot truong hop: ca bang khong co gi ngoai phong doan.
    --
    -- Truoc de 0.60 va no cat nham bang that: mot bang motorcycles server doc ra
    -- 6 o, manh nhat 0.53, bi bo. Rieng de bai motorcycles co 17 bang bi bo nhu
    -- vay trong khi cung de bai do tra loi duoc 67 bang - khong phai model
    -- khong biet xe may, ma la cai nguong thu hai qua chat.
    ANSWER_MIN_CONF = 0.45,

    -- San cho CAC LUOT SAU cua bang reload. Thap hon luot dau, va co ly do:
    -- anh moi thay vao thuong chi hien mot phan vat the nen diem tu nhien thap
    -- hon, khong phai vi doan bua.
    --
    -- Do tren log that. Dung mot san 0.45 cho moi luot thi bo nham o that:
    --    vong 23 luot 2: bo o 0 (0.43) va o 8 (0.32) -> nop khi con anh khop
    --    vong 25 luot 3: bo o 4 (0.33) -> nop khi con anh khop
    -- ca hai bi tu choi voi "Please select all matching images" (chon thieu).
    -- Con neu khong loc gi ca thi o rac chui vao: mot bang bam 0.08 o luot sau
    -- va hong ca cum.
    --
    -- 0.25 nam giua hai tang cuu vot cua server: VISION_RETRY_CONFIDENCE (0.25)
    -- va VISION_LASTRESORT_CONFIDENCE (0.05). Giu lai tang retry, bo tang doan
    -- lieu - dung ranh gioi ma server tu dat ra.
    LATER_PASS_MIN_CONF = 0.25,
    -- Khong ngu cung nua: doi den khi luoi thoi doi. Day chi la tran tren.
    RELOAD_SETTLE_MAX = 10000,
    -- Bang khong he doi sau ngan nay thi khong co anh thay the nao ca. Dat
    -- 3000 vi tren log that anh thay the bat dau mo dan trong vong ~1-2 giay;
    -- 3 giay du rong de khong cat nham, ma khong phi pham ngan sach 600 giay.
    RELOAD_CHANGE_MAX = 3000,

    -- Bao lai cho server biet reCAPTCHA chap nhan hay tu choi. Tat di thi server
    -- van giai binh thuong, chi la khong bao gio biet minh dung hay sai va
    -- khong tu tich duoc nhan nao.
    BAO_PHAN_QUYET = true,

    LOG_PATH    = "/var/mobile/Media/1ferver/lua/scripts/captcha_solver_log.txt",

    -- Che do thu: doc anh tu file thay vi chup man hinh, va KHONG bam gi ca.
    -- Dat 2 bien nay trong 1 script khac roi dofile file nay de kiem tra toan
    -- bo duong di (OCR -> server -> toa do) ma khong dong vao man hinh that.
    TEST_IMAGE  = _G.CAPTCHA_TEST_IMAGE or nil,
    NO_TAP      = _G.CAPTCHA_NO_TAP == true,

    -- Luu anh truoc khi tra loi va anh ngay sau khi bam VERIFY, de xem
    -- reCAPTCHA phan hoi the nao (co bao "Please try again" hay khong).
    DEBUG_DIR   = _G.CAPTCHA_DEBUG_DIR or nil,
}

-- Cho phep mot script khac ghi de bat ky muc nao o tren truoc khi dofile file
-- nay. Dung de tach hai che do chay ma khong phai nhan doi ca file:
--
--   demo (debugrun.lua)      : chay lien tuc, so ao, bam 送信 thoai mai
--   that (AEON_PHONEJP.lua)  : giai DUNG MOT lan, so that, khong tu bam 送信
--
-- Chi ghi de nhung khoa DA CO san, de mot dong go sai khong am tham tao ra
-- cai gi moi.
if type(_G.CAPTCHA_OVERRIDE) == "table" then
    for key, value in pairs(_G.CAPTCHA_OVERRIDE) do
        if CFG[key] ~= nil then
            CFG[key] = value
        end
    end
end

-- ---------------------------------------------------------------- log
local function LOG(...)
    local parts = {}
    for i = 1, select("#", ...) do
        parts[#parts + 1] = tostring((select(i, ...)))
    end
    local line = os.date("%H:%M:%S ") .. table.concat(parts, " ")
    -- Ghi THEM (append) tung dong ngay khi co - KHONG giu lai lich su trong
    -- RAM va rewrite lai TOAN BO file moi dong nhu ban cu. Ban cu la O(n^2)
    -- theo so dong (vua ton CPU vua giu 1 chuoi noi ngay cang to trong bo nho
    -- cho toi khi GC don), ma may nay von da can RAM (xem ghi chu o
    -- AEON_PHONEJP.lua ve uptime 224 ngay + RAM con trong rat it). Van giu
    -- dung tinh chat cu: script chet giua chung van con nguyen log den thoi
    -- diem chet, vi moi dong duoc ghi xuong dia ngay lap tuc.
    local ok, f = pcall(io.open, CFG.LOG_PATH, "a")
    if ok and f then
        pcall(function() f:write(line, "\n") end)
        pcall(function() f:close() end)
    end
    sys.log(line)
end

local function rnd(a, b) return math.random(a, b) end

-- Chieu cao man hinh, dung de biet dau la "nua duoi" khi tim nut.
local SCREEN_H = 1334
do
    local ok, _, h = pcall(function() return screen.size() end)
    if ok and tonumber(h) then SCREEN_H = tonumber(h) end
end

--- Anh dang lam viec: man hinh that, hoac file anh khi dang thu.
local function grab_screen()
    if CFG.TEST_IMAGE then
        return image.load_file(CFG.TEST_IMAGE)
    end
    return screen.image()
end

--- task_id cua nhung bang da tra loi ke tu lan VERIFY truoc.
---
--- reCAPTCHA cham theo CUM chu khong theo tung bang: mot lan bam VERIFY phan
--- xu cho MOI bang da di qua NEXT truoc do. Nen phan quyet phai gan cho ca danh
--- sach, khong phai chi bang cuoi.
local cum_task = {}


local function do_tap(x, y)
    if CFG.NO_TAP then
        LOG("   [THU] bo qua cu bam tai", x, y)
        return
    end
    -- Cham - giu - nhac, va truot mot hai pixel trong luc giu. `touch.tap` la
    -- cham xuong nhac len trong 0ms tai dung mot toa do, khong ngon tay nao lam
    -- duoc nhu vay.
    -- Cham xuong, giu mot nhip, nhac len - KHONG di chuyen ngon tay.
    --
    -- Toi da tung them buoc "truot vai pixel cho giong nguoi that" vao day va no
    -- pha ngay: WebView hieu cu truot do la KEO chu khong phai CHAM, nen o khong
    -- duoc chon. Do tren log: lan chay do la lan DUY NHAT co hien tuong "da bam
    -- ma nut van con la SKIP" (11% so vong) - nut chi hien SKIP khi chua o nao
    -- duoc chon. Muoi hai lan chay truoc do deu 0%.
    --
    -- Phan "giong nguoi that" van con nguyen va nam o cho an toan: vi tri cham
    -- da le tam o san, con nhip thi ngau nhien o TAP_GAP/LOOK/HESITATE.
    touch.on(x, y)
    sys.msleep(rnd(CFG.TOUCH_HOLD_MIN, CFG.TOUCH_HOLD_MAX))
    touch.off(x, y)
end

-- ---------------------------------------------------------------- http
-- Chu ky dang bang (v20250625+) dung cho ca get lan post, ro rang hon dang
-- tham so vi tri va la cach duy nhat gui duoc multipart.
local API_KEY = CFG.MASTER_KEY

local function http_json(method, path, opts)
    opts = opts or {}
    local req = {
        url = CFG.SERVER .. path,
        timeout = CFG.HTTP_TIMEOUT,
        headers = { ["X-API-Key"] = API_KEY },
    }
    for k, v in pairs(opts) do req[k] = v end

    local fn = (method == "POST") and http.post or http.get
    local ok, code, _, body = pcall(fn, req)
    if not ok then
        LOG("   http loi:", tostring(code))
        return nil, nil
    end
    if code ~= 200 then
        LOG("   http", method, path, "->", tostring(code), tostring(body):sub(1, 200))
        return code, nil
    end

    local decoded_ok, data = pcall(json.decode, body)
    if not decoded_ok then
        LOG("   json hong:", tostring(body):sub(1, 200))
        return code, nil
    end
    return code, data
end

--- Bao cho server biet reCAPTCHA da chap nhan hay tu choi.
---
--- Day la manh con thieu cua ca he thong. Server giu anh, de bai va cau tra loi
--- cua chinh no, nhung khong bao gio biet dung hay sai - chi may nay doc duoc
--- dong chu reCAPTCHA hien ra. Noi hai dau lai thi bang DUOC CHAP NHAN tro
--- thanh nhan chuan xac mien phi: moi o trong do deu co nhan xac dinh.
---
--- Goi mot the cho ca cum, khong goi tung bang: han muc API_RATE_LIMIT la
--- 60/phut va dung CHUNG voi chinh viec nop bai, nen mot cum 5 bang goi 5 lan
--- la an vao han muc cua viec giai.
---
--- Loi o day khong duoc lam gi ca: bao phan quyet la viec phu, mat mot lan bao
--- chi mat mot nhan, con lam hong vong giai thi mat ca cum.
local function bao_phan_quyet(verdict, reason)
    if not CFG.BAO_PHAN_QUYET or #cum_task == 0 then
        cum_task = {}
        return
    end
    local n = #cum_task
    local ok = pcall(function()
        http_json("POST", "/api/v1/tasks/verdict-batch", {
            json = { task_ids = cum_task, verdict = verdict, reason = reason or "" },
        })
    end)
    LOG(string.format("   bao phan quyet: %s cho %d bang%s",
        verdict, n, ok and "" or " (that bai, bo qua)"))
    cum_task = {}
end

--- Xin khoa rieng cho may. Khong xin duoc thi dung khoa master.
local function register_device()
    local code, data = http_json("POST", "/api/v1/devices/register", {
        json = { device_id = CFG.DEVICE_ID, name = "XXTouch iPhone SE" },
    })
    if code == 200 and data and data.api_key then
        API_KEY = data.api_key
        LOG("Da dang ky thiet bi, dung khoa rieng.")
    else
        LOG("Dang ky that bai, dung khoa master.")
    end
end

-- ---------------------------------------------------------------- OCR
--- Tra ve danh sach {text=, x=, y=, w=, h=} theo toa do TUYET DOI cua man hinh.
local function ocr_lines(img)
    local ok, _, boxes = pcall(function() return img:apple_ocr() end)
    if not ok or type(boxes) ~= "table" then return {} end

    local out = {}
    for i = 1, #boxes do
        local b = boxes[i]
        if type(b) == "table" and b.text then
            out[#out + 1] = {
                text = tostring(b.text),
                x = tonumber(b.x) or 0,
                y = tonumber(b.y) or 0,
                w = tonumber(b.w) or 0,
                h = tonumber(b.h) or 0,
            }
        end
    end
    table.sort(out, function(p, q) return p.y < q.y end)
    return out
end

local function find_line(lines, pattern)
    for i = 1, #lines do
        if lines[i].text:lower():find(pattern, 1, true) then return lines[i], i end
    end
    return nil, nil
end

--==================================================================
-- NGON NGU CUA reCAPTCHA
--
-- Google hien captcha theo ngon ngu cua may, khong phai tieng Anh mac dinh.
-- Tren mot may de tieng Viet, de bai la "Chon tat ca hinh vuong co / xe gan
-- may", nut la "BO QUA" - va bo giai nay chi dò chu tieng Anh nen KHONG NHAN
-- RA do la captcha. No ngoi cho 3 phut roi bao "khong giai duoc sau 0 vong":
-- im lang chiu thua, va khong he noi ly do that.
--
-- Bo dau truoc khi so, vi OCR doc dau tieng Viet rat hay sai ("hình" thanh
-- "hinh", "hlnh", "hình"). Bo dau ca hai ben thi mot chu sai dau van khop.
--==================================================================
local ACCENTS = {
    ["i̇"]="i", ["à"]="a", ["á"]="a", ["â"]="a", ["ã"]="a", ["ä"]="a",
    ["å"]="a", ["è"]="e", ["é"]="e", ["ê"]="e", ["ë"]="e", ["ì"]="i",
    ["í"]="i", ["î"]="i", ["ï"]="i", ["ò"]="o", ["ó"]="o", ["ô"]="o",
    ["õ"]="o", ["ö"]="o", ["ù"]="u", ["ú"]="u", ["û"]="u", ["ü"]="u",
    ["ý"]="y", ["ÿ"]="y", ["ā"]="a", ["ă"]="a", ["ą"]="a", ["ď"]="d",
    ["đ"]="d", ["ē"]="e", ["ĕ"]="e", ["ė"]="e", ["ę"]="e", ["ě"]="e",
    ["ĩ"]="i", ["ī"]="i", ["ĭ"]="i", ["į"]="i", ["ō"]="o", ["ŏ"]="o",
    ["ő"]="o", ["ũ"]="u", ["ū"]="u", ["ŭ"]="u", ["ů"]="u", ["ű"]="u",
    ["ų"]="u", ["ŷ"]="y", ["ơ"]="o", ["ư"]="u", ["ǎ"]="a", ["ǐ"]="i",
    ["ǒ"]="o", ["ǔ"]="u", ["ǖ"]="u", ["ǘ"]="u", ["ǚ"]="u", ["ǜ"]="u",
    ["ǟ"]="a", ["ǡ"]="a", ["ǫ"]="o", ["ǭ"]="o", ["ǻ"]="a", ["ȁ"]="a",
    ["ȃ"]="a", ["ȅ"]="e", ["ȇ"]="e", ["ȉ"]="i", ["ȋ"]="i", ["ȍ"]="o",
    ["ȏ"]="o", ["ȕ"]="u", ["ȗ"]="u", ["ȧ"]="a", ["ȩ"]="e", ["ȫ"]="o",
    ["ȭ"]="o", ["ȯ"]="o", ["ȱ"]="o", ["ȳ"]="y", ["ḁ"]="a", ["ḋ"]="d",
    ["ḍ"]="d", ["ḏ"]="d", ["ḑ"]="d", ["ḓ"]="d", ["ḕ"]="e", ["ḗ"]="e",
    ["ḙ"]="e", ["ḛ"]="e", ["ḝ"]="e", ["ḭ"]="i", ["ḯ"]="i", ["ṍ"]="o",
    ["ṏ"]="o", ["ṑ"]="o", ["ṓ"]="o", ["ṳ"]="u", ["ṵ"]="u", ["ṷ"]="u",
    ["ṹ"]="u", ["ṻ"]="u", ["ẏ"]="y", ["ẙ"]="y", ["ạ"]="a", ["ả"]="a",
    ["ấ"]="a", ["ầ"]="a", ["ẩ"]="a", ["ẫ"]="a", ["ậ"]="a", ["ắ"]="a",
    ["ằ"]="a", ["ẳ"]="a", ["ẵ"]="a", ["ặ"]="a", ["ẹ"]="e", ["ẻ"]="e",
    ["ẽ"]="e", ["ế"]="e", ["ề"]="e", ["ể"]="e", ["ễ"]="e", ["ệ"]="e",
    ["ỉ"]="i", ["ị"]="i", ["ọ"]="o", ["ỏ"]="o", ["ố"]="o", ["ồ"]="o",
    ["ổ"]="o", ["ỗ"]="o", ["ộ"]="o", ["ớ"]="o", ["ờ"]="o", ["ở"]="o",
    ["ỡ"]="o", ["ợ"]="o", ["ụ"]="u", ["ủ"]="u", ["ứ"]="u", ["ừ"]="u",
    ["ử"]="u", ["ữ"]="u", ["ự"]="u", ["ỳ"]="y", ["ỵ"]="y", ["ỷ"]="y",
    ["ỹ"]="y",
}

local function bo_dau(s)
    s = tostring(s or ""):lower()
    -- gsub tren tung ky tu UTF-8 (byte dau 0xC0-0xFF keo theo cac byte 0x80-0xBF)
    -- Dai byte UTF-8: byte dau 0xC2-0xF4, cac byte sau 0x80-0xBF.
    -- Ghep mau bang string.char chu KHONG go escape kieu backslash-194:
    -- chuoi do di qua may lop sinh code va da bi bien thanh ky tu dieu
    -- khien mot lan roi, lam CA FILE khong nap duoc. string.char khong
    -- co gi de bien dang.
    local dau, cuoi = string.char(194), string.char(244)
    local sau_dau, sau_cuoi = string.char(128), string.char(191)
    local mau = "[" .. dau .. "-" .. cuoi .. "][" .. sau_dau .. "-" .. sau_cuoi .. "]*"
    return (s:gsub(mau, function(c)
        return ACCENTS[c] or c
    end))
end

-- Moi y nghia mot bo cach noi. Tieng Anh truoc vi do la mac dinh, tieng Viet
-- da bo dau san de so voi chuoi cung da bo dau.
-- CHI TIENG ANH. Cac cach noi tieng Viet da tung duoc them vao day roi BO RA:
-- may test de tieng Anh, va them ngon ngu thu hai vao duong dieu khien chinh
-- lam ty le hong/vong tang tu 11% len 40% trong mot dot chay that. Bench khong
-- bat duoc chuyen do - no cham ANH, con day la luong DIEU KHIEN (nhan ra
-- captcha, doc de bai, tim nut, doc loi tu choi).
--
-- Neu sau nay can chay tren may de tieng Viet thi them lai vao tung nhom, va
-- nho: `tim_ngu` va `find_button` deu da co san co che thu chuoi DAU TIEN theo
-- dung cach cu (khong bo dau, gioi han 8 ky tu) roi moi thu cac chuoi sau.
-- Tuc chi can them chuoi vao cuoi moi nhom, duong tieng Anh van nguyen ven.
--
--     bang_o     : "chon tat ca hinh vuong co"
--     bang_anh   : "chon tat ca hinh anh co"
--     nut_verify : "xac minh"      nut_skip : "bo qua"    nut_next : "tiep theo"
--     thu_lai    : "vui long thu lai"
--     chon_thieu : "chon tat ca hinh anh phu hop"
--     anh_moi    : "kiem tra ca cac hinh anh moi"
local NGU = {
    bang_o     = { "select all squares with" },
    bang_anh   = { "select all images with" },
    nut_verify = { "verify" },
    nut_skip   = { "skip" },
    nut_next   = { "next" },
    thu_lai    = { "try again" },
    chon_thieu = { "select all matching" },
    anh_moi    = { "check the new images" },
}

--- Dong nao chua BAT KY cach noi nao trong nhom? Tra ve dong + chi so.
---
--- THU TIENG ANH TRUOC, VA THU DUNG CACH CU: ha chu thuong, khong bo dau. Chi
--- khi khong thay gi moi thu tiep cac cach noi khac (da bo dau).
---
--- Ly do tach doi nhu vay: bo dau doi chuoi truoc khi so, va mot thay doi nhu
--- the tren duong di CHINH cua bang tieng Anh la thay doi hanh vi o cho dang
--- chay tot. Bench khong do duoc phan nay - no cham anh, con day la luong dieu
--- khien. Nen duong cu duoc giu nguyen tung byte, duong moi chi la loi thoat.
local function tim_ngu(lines, nhom)
    local cachs = NGU[nhom]
    -- Vong 1: dung cach cu, chuoi dau tien (tieng Anh), khong bo dau.
    for i = 1, #lines do
        if lines[i].text:lower():find(cachs[1], 1, true) then
            return lines[i], i
        end
    end
    -- Vong 2: cac ngon ngu khac, co bo dau.
    for k = 2, #cachs do
        for i = 1, #lines do
            if bo_dau(lines[i].text):find(cachs[k], 1, true) then
                return lines[i], i
            end
        end
    end
    return nil, nil
end

--- De bai la dong ngay DUOI dong "select all squares with".
--- Dong do la chu in dam co chieu cao lon hon han, dung de kiem tra cheo.
local function read_prompt(lines)
    local _, idx = tim_ngu(lines, "bang_o")
    if not idx then
        _, idx = tim_ngu(lines, "bang_anh")
    end
    if not idx then return nil end

    for i = idx + 1, #lines do
        local t = lines[i].text
        -- Bo qua dong huong dan, chi lay danh tu de bai.
        if not t:lower():find("if there are none", 1, true) and #t > 1 then
            return t
        end
    end
    return nil
end

local function trim(s) return (s:gsub("^%s+", ""):gsub("%s+$", "")) end

--- Nut duoi cung ben phai: SKIP khi chua chon o nao, VERIFY khi da chon,
--- NEXT khi de bai con nhieu buoc.
---
--- So khop bang 3 KY TU DAU chu khong phai ca chu: OCR doc nut "VERIFY" thanh
--- "VERIEY" (F ra E) tren font nay, va so khop chinh xac lam ca luong reload
--- ket cung - khong bam duoc nut nao suot 50 vong.
---
--- Van khong duoc tim chuoi con trong ca dong: dong huong dan
--- "Click verify once there are none left." va "If there are none, click skip"
--- deu chua ten nut, va chung nam trong khung de bai -> bam vao do la bam
--- trung anh captcha. Hai rao chan: dong phai BAT DAU bang tien to do, va phai
--- nam o nua duoi man hinh, noi hang nut that su o.
local BUTTON_PREFIXES = { verify = "ver", skip = "ski", next = "nex" }

local function find_button(lines, screen_h)
    local floor_y = (screen_h or 1334) * 0.55
    local best, best_label
    for _, want in ipairs({ "verify", "skip", "next" }) do
        -- Moi nut co nhieu cach viet theo ngon ngu may ("VERIFY" / "XAC MINH",
        -- "SKIP" / "BO QUA", "NEXT" / "TIEP THEO"). So 3 ky tu dau la du de
        -- chiu duoc OCR doc nham mot chu ("VERIEY" van khop "ver").
        local cachs = NGU["nut_" .. want]
        for k = 1, #cachs do
            local prefix = cachs[k]:sub(1, 3)
            -- Cach 1 (tieng Anh) giu NGUYEN luat cu: ha chu thuong, khong bo
            -- dau, gioi han 8 ky tu. Cac cach sau moi noi ra 12 ky tu de chua
            -- duoc "xac minh", "tiep theo".
            local gioi_han = (k == 1) and 8 or 12
            for i = 1, #lines do
                local text = (k == 1) and trim(lines[i].text:lower())
                                       or trim(bo_dau(lines[i].text))
                if #text <= gioi_han and text:sub(1, #prefix) == prefix
                   and lines[i].y >= floor_y then
                    if not best or lines[i].y > best.y then
                        best, best_label = lines[i], want
                    end
                end
            end
            if best then break end
        end
        if best then break end
    end

    if not best then return nil, nil, nil end
    return best.x + best.w / 2, best.y + best.h / 2, best_label
end

--- Loai "reload": de bai noi "images" chu khong phai "squares". Moi o la MOT
--- anh rieng; bam o nao thi o do mo di va thay bang anh moi, phai bam tiep cho
--- den khi khong con anh nao khop. Bam mot luot roi VERIFY ngay la tra loi
--- thieu -> sai. Loai nay cung phai cham diem TUNG O, vi ca bang khong con la
--- mot canh lien tuc de nhin tong the.
local function is_reload_variant(lines)
    return tim_ngu(lines, "bang_anh") ~= nil
end

local function captcha_on_screen(lines)
    return tim_ngu(lines, "bang_o") ~= nil or tim_ngu(lines, "bang_anh") ~= nil
end

-- ---------------------------------------------------------------- server
--- So lan bi reCAPTCHA bac lien tiep. Chi khi dang bi bac moi nho toi bo giai
--- tra tien - moi lan goi no la mat tien that, va server KHONG bao gio tu goi.
local stuck_streak = 0

local function submit(png_bytes, prompt, strategy)
    local code, data = http_json("POST", "/api/v1/tasks", {
        multipart = {
            device_id    = CFG.DEVICE_ID,
            grid_rows    = "0",   -- 0 = server tu do so hang
            grid_columns = "0",   -- 0 = server tu do so cot
            target_class = prompt,
            strategy     = strategy or "auto",
            allow_teacher = (stuck_streak >= CFG.TEACHER_AFTER_FAILS) and "1" or "0",
            image = {
                filename     = "captcha.png",
                content_type = "image/png",
                data         = png_bytes,
            },
        },
    })
    if code == 200 and data and data.task_id then return data.task_id end
    return nil
end

local function await_result(task_id)
    local waited = 0
    while waited < CFG.POLL_MAX do
        local code, data = http_json("GET", "/api/v1/tasks/" .. task_id)
        if code == 200 and data then
            if data.status == "completed" then return data end
            if data.status == "failed" then
                LOG("   task that bai:", tostring(data.error_message))
                return nil
            end
        end
        sys.msleep(CFG.POLL_EVERY)
        waited = waited + CFG.POLL_EVERY
    end
    LOG("   qua han cho ket qua")
    return nil
end

-- ---------------------------------------------------------------- vong giai
--- Tra ve "solved" | "retry" | "stop"
--- Chup - gui - bam mot luot cho bang hien tai.
--- Tra ve: so o da bam, hoac nil khi can chup lai, hoac "unsupported".
--- Van tay cua o da bam, theo tung vong.
---
--- Bang reload doi anh sau moi cu bam, nen bam LAI cung mot VI TRI la dung khi
--- anh o do da khac - do la anh moi, va no cung co the khop de bai. Nhung neu
--- anh khong doi thi bam lai la BO CHON cai vua chon.
---
--- Nen khoa theo NOI DUNG chu khong theo vi tri: lay van tay vai diem anh trong
--- o, doi van tay nghia la anh moi -> duoc bam tiep.
local tapped_sig = {}
-- Dem so lan da bo qua bang reload trong CUNG mot captcha. Khong dat lai moi
-- vong: dat lai moi vong thi khong bao gio cham tran, va script se doi bang mai
-- mai neu reCAPTCHA cu tra ve bang reload.
local reload_skips = 0
--- Luoi cua lan doc gan nhat, de biet lay mau van tay o dau.
local last_grid = nil
-- Bao nhieu bang lien tiep khong chon duoc o nao. Dem de khong reload vo tan
-- neu reCAPTCHA cu tra ve mot loai bang ma server chua doc duoc.
local empty_streak = 0

--- Van tay ca luoi: mau tai 36 diem trai deu tren vung luoi.
local function board_sig(img, g)
    if not g or not g.x then return "" end
    local parts = {}
    for i = 1, 6 do
        for j = 1, 6 do
            local x = math.floor(g.x + g.width * i / 7)
            local y = math.floor(g.y + g.height * j / 7)
            local ok, c = pcall(function() return img:get_color(x, y) end)
            parts[#parts + 1] = ok and tostring(c) or "?"
        end
    end
    return table.concat(parts, ",")
end

--- Cho den khi luoi thoi doi, thay vi ngu mot khoang co dinh.
---
--- Anh thay the KHONG hien ra ngay: no mo dan. Ngu cung 2.2 giay la doan mo -
--- chup som thi bat duoc anh cu chong len anh moi, va bo do vat nhin vao mot
--- buc anh lai. Doi den khi hai lan chup lien tiep giong nhau thi chac chan
--- anh da ve xong, va thuong con NHANH hon 2.2 giay.
--- Dem so diem khac nhau giua hai van tay.
local function sig_diff(a, b)
    if a == "" or b == "" then return 99 end
    local n = 0
    local ib = b:gmatch("[^,]+")
    for pa in a:gmatch("[^,]+") do
        local pb = ib()
        if pb == nil or pa ~= pb then n = n + 1 end
    end
    return n
end

local function wait_until_still(g, max_ms)
    local first, prev, waited = nil, nil, 0
    local da_doi = false
    while waited < (max_ms or 10000) do
        local shot = grab_screen()
        local sig = board_sig(shot, g)
        shot:destroy()
        if first == nil then first = sig end

        -- Phai thay bang DOI da, roi moi xet chuyen no THOI DOI.
        --
        -- Truoc day chi xet "thoi doi": lan lap dau ghi prev, lan thu hai so
        -- sanh. Neu anh thay the chua kip bat dau mo dan thi hai lan chup lien
        -- tiep giong het nhau - van la anh CU - va ham tuyen bo "ve xong" sau
        -- 350ms trong khi chua co gi thay doi. Bat duoc tren log that: mot vong
        -- bao ve xong sau 1050ms trong khi cac vong khac mat 5600-7700ms, va
        -- dung vong do nop khi bang chua xong roi bi tu choi.
        if not da_doi and first ~= "" and sig ~= "" and sig_diff(first, sig) > 2 then
            da_doi = true
        end

        -- So khop TUYET DOI thi mot vai diem nhap nhay la coi nhu chua xong, va
        -- vong cho chay het gio vo ich. Chenh nhau <= 2 trong 36 diem la xong.
        if da_doi and prev and sig ~= "" and sig_diff(prev, sig) <= 2 then
            LOG("   anh da ve xong sau " .. waited .. "ms")
            return
        end

        -- Bang khong he doi sau ngan nay thi that su khong co anh moi nao - vi
        -- du bam trung o khong phai anh. Cho tiep chi phi pham thoi gian.
        if not da_doi and waited >= CFG.RELOAD_CHANGE_MAX then
            LOG("   bang khong doi sau " .. waited .. "ms, khong co anh moi")
            return
        end

        prev = sig
        sys.msleep(350)
        waited = waited + 350
    end
    LOG("   anh van doi sau " .. waited .. "ms, di tiep")
end

--- Van tay re tien: mau tai 9 diem trai deu trong o.
local function tile_sig(img, d)
    if not d.bbox then return tostring(d.cell) end
    local parts = {}
    for i = 1, 3 do
        for j = 1, 3 do
            local x = math.floor(d.bbox.x1 + (d.bbox.x2 - d.bbox.x1) * i / 4)
            local y = math.floor(d.bbox.y1 + (d.bbox.y2 - d.bbox.y1) * j / 4)
            local ok, c = pcall(function() return img:get_color(x, y) end)
            parts[#parts + 1] = ok and tostring(c) or "?"
        end
    end
    return table.concat(parts, ",")
end

--- Van tay do sang cua dau tich, luoi 8x8, cat tu anh that da xac nhan bang mat.
--- Vien sang 245-255 bao quanh dia toi 94-148: dia mau tren nen TRANG.
local MAU_TICH = {
    254, 254, 252, 220, 245, 252, 251, 255,
    250, 244, 107, 105, 105, 113, 248, 254,
    254, 100, 105, 101, 145, 144, 233, 255,
    249,  97, 249, 148, 145,  94, 143, 176,
    249, 128, 102, 149, 100, 102, 161, 176,
    253, 233, 118, 104,  97, 139, 171, 176,
    254, 253, 243, 162, 163, 173, 177, 178,
    255, 254, 255, 149, 183, 184, 181, 183,
}
local MAU_N = 8
--- Nguong 0.80 nam giua 0.641 (troi cao nhat) va 0.988 (tich thap nhat).
local TICH_NGUONG = 0.80

--- O nay da duoc chon chua? KHOP MAU dau tich o goc tren trai.
---
--- reCAPTCHA danh dau o da chon bang mot dia XANH co dau tich trang, dat sat
--- goc tren trai, va thu nho anh lai de lo vien trang.
---
--- KHONG do mau. Bon lan thu do mau deu hong vi bau troi va dau tich CUNG MOT
--- MAU: tich RGB(32,118,233), troi dam RGB(65,126,197). Moi nguong mau deu co
--- mot bau troi lot qua, va bang `traffic lights` thi troi chiem gan het o.
---
--- Khop mau so HINH: dia toi tren nen sang. Troi la mang phang nen tuong quan
--- rat thap. Khong can truot mau vi dau tich luon o dung mot cho so voi o.
local function da_chon(img, g, cell)
    if not (g and g.rows and g.columns and g.width and g.height) then return false end
    local cols = tonumber(g.columns) or 0
    local rows = tonumber(g.rows) or 0
    if cols < 1 or rows < 1 then return false end

    local cw, ch = g.width / cols, g.height / rows
    local x0 = g.x + (cell % cols) * cw
    local y0 = g.y + math.floor(cell / cols) * ch
    -- 30% be rong o: du de om ca dia LAN nen trang quanh no.
    local s = math.min(cw, ch) * 0.30
    if s < MAU_N then return false end

    local o, tong = {}, 0
    for j = 0, MAU_N - 1 do
        for i = 0, MAU_N - 1 do
            local x = math.floor(x0 + s * (i + 0.5) / MAU_N)
            local y = math.floor(y0 + s * (j + 0.5) / MAU_N)
            local v = 0
            local ok, c = pcall(function() return img:get_color(x, y) end)
            if ok and type(c) == "number" then
                local r = math.floor(c / 65536) % 256
                local gr = math.floor(c / 256) % 256
                local b = c % 256
                -- Do sang theo cong thuc luminance, cung cach cv2 chuyen sang xam.
                v = 0.299 * r + 0.587 * gr + 0.114 * b
            end
            o[#o + 1] = v
            tong = tong + v
        end
    end

    local n = #o
    if n < MAU_N * MAU_N then return false end
    local tb_o = tong / n
    local tb_m = 0
    for k = 1, n do tb_m = tb_m + MAU_TICH[k] end
    tb_m = tb_m / n

    -- Tuong quan Pearson giua o va mau.
    local tren, do_o, do_m = 0, 0, 0
    for k = 1, n do
        local a = o[k] - tb_o
        local b = MAU_TICH[k] - tb_m
        tren = tren + a * b
        do_o = do_o + a * a
        do_m = do_m + b * b
    end
    local mau_so = math.sqrt(do_o * do_m)
    if mau_so < 1e-6 then return false end
    return (tren / mau_so) > TICH_NGUONG
end


local function answer_board(round, pass_no, strategy)
    local img = grab_screen()
    local lines = ocr_lines(img)

    if not captcha_on_screen(lines) then
        img:destroy()
        return "gone"
    end

    local prompt = read_prompt(lines)
    if not prompt then
        LOG("   khong doc duoc de bai, chup lai")
        img:destroy()
        return nil
    end
    if pass_no == 1 then LOG("   de bai: [" .. prompt .. "]") end

    local png = img:png_data()
    if CFG.DEBUG_DIR then
        img:save_to_jpeg_file(string.format("%sr%03d_p%d_board.jpg", CFG.DEBUG_DIR, round, pass_no), 70)
    end
    img:destroy()
    if type(png) ~= "string" or #png == 0 then
        LOG("   khong lay duoc anh")
        return nil
    end

    local task_id = submit(png, prompt, strategy)
    if not task_id then return nil end
    -- Ghi vao cum ngay khi nop, truoc ca khi co ket qua: bang nay da la mot
    -- phan cua cum va se duoc cham cung cac bang khac o lan VERIFY toi.
    cum_task[#cum_task + 1] = task_id
    local res = await_result(task_id)
    if not res then return nil end

    -- Server khong thay luoi nao trong anh (khung trong, chua ve xong...).
    -- Luc do "khong tim thay o" KHONG co nghia la khong co gi -> chup lai,
    -- dung bam SKIP (bam SKIP luc do la tra loi sai mot cach chac chan).
    if res.grid_detected == false then
        LOG("   server khong thay luoi trong anh, chup lai")
        sys.msleep(900)
        return nil
    end

    local g = res.grid or {}
    last_grid = g
    if pass_no == 1 then
        LOG(string.format("   luoi %sx%s tai (%s,%s) %sx%s  [%s]",
            tostring(g.rows), tostring(g.columns), tostring(g.x), tostring(g.y),
            tostring(g.width), tostring(g.height), tostring(res.strategy)))
    end

    if res.target and res.target.supported == false then
        -- Khong model nao biet de bai nay. Bam SKIP con hon doan bua.
        LOG("   de bai ngoai kha nang model -> SKIP")
        return "unsupported"
    end

    -- reCAPTCHA phu bo loc PHA HUY len mot so bang: hat nhieu nang, hoac giam
    -- mau cong tang bien lam anh thanh mang den trang lom dom. Server do bang
    -- gradient ngang cua vung luoi va bao ve qua co `degraded`.
    --
    -- Bang nhu vay KHONG giai duoc, khong phai giai kho: da thu 8 cach phuc hoi
    -- anh (gaussian/median/bilateral/fastNlMeans nhieu muc), keo do nhieu xuong
    -- thap hon ca bang binh thuong, van khong ra mot o nao. Thong tin bi pha
    -- huy that. Mat nguoi cung khong tim ra vat the trong nhung bang do.
    --
    -- Nen doi bang thay vi tra loi: bam reload MIEN PHI va khong tinh la sai,
    -- con tra loi mot bang vo vong thi an mot luot hong CO cham diem.
    if pass_no == 1 and res.degraded then
        LOG(string.format("   bang bi bo loc pha huy (grad %s) -> khong giai duoc, doi bang",
            tostring(res.degraded_grad)))
        return "distrust"
    end

    local dets = res.detections or {}
    LOG("   luot " .. pass_no .. ": tim thay " .. #dets .. " o")

    -- De bai ngoai COCO (stairs, crosswalk, chimney) do tile classifier tra loi,
    -- va no co kieu hong rat dac trung: bat nham NEN chu khong phai vat the, roi
    -- cham ca loat o gan 1.00. Mot bang "stairs" that chi co cau thang o 1-2 o,
    -- nhung vach van ngang cua ngoi nha trong y het bac thang - no da nhan 7/16
    -- o voi do tin 0.97-1.00 trong khi cau thang chi nam o mot o.
    --
    -- Cat bot top-k khong cuu duoc vi chinh THU TU da sai. Nhung bang nhu vay
    -- tra loi kieu gi cung hong, ma bam reload thi mien phi - doi bang khac con
    -- hon dot ca cum. Chi ap cho luot dau, de khong pha luong reload nhieu luot.
    -- Ap cho ca "tile" (classifier) lan "clip" (zero-shot): ca hai deu tra loi
    -- theo tung o va deu tung nhan bua ca mang - classifier cham 7/16 o la
    -- "stairs", CLIP cham 7/16 o la "taxi", tren hai bang khac nhau.
    local by_tile = res.strategy == "tile" or res.strategy == "clip"
    if pass_no == 1 and by_tile and g.rows and g.columns then
        local total = g.rows * g.columns
        if total > 0 and #dets > total * CFG.TILE_CLAIM_MAX then
            LOG("   tile classifier nhan " .. #dets .. "/" .. total
                .. " o -> khong dang tin, doi bang")
            return "distrust"
        end
    end

    -- Mot o yeu keo ca bang xuong, va mot bang sai keo ca cum xuong. Chi xet
    -- luot dau: o luot sau cua bang reload, anh moi hien ra co the mo hon that,
    -- va luc do da bam roi nen doi bang khong con y nghia.
    if pass_no == 1 and #dets > 0 then
        -- Xet o MANH NHAT, khong phai o yeu nhat. Bo qua bang chi vi mot o yeu
        -- lam mat 25% so bang, ma o yeu do van co the dung; con neu ca bang
        -- khong co lay MOT o nao thuyet phuc thi tra loi that su la doan. Do
        -- tren 173 vong that: luat nay bo qua 9% thay vi 25%.
        local best = 0.0
        for i = 1, #dets do
            local c = tonumber(dets[i].confidence) or 0
            if c > best then best = c end
        end
        if best < CFG.ANSWER_MIN_CONF then
            LOG(string.format("   ca bang khong o nao qua %.2f (manh nhat %.2f)"
                .. " -> doan bua, doi bang", CFG.ANSWER_MIN_CONF, best))
            return "distrust"
        end
    end

    -- Bo RIENG nhung o tu tang cuu vot cua server (diem 0.05-0.25), giu nguyen
    -- bang. Mot o rac di kem mot o dung van lam hong ca cum, ma bo ca bang thi
    -- mat luon nhung o dung.
    --
    -- Do tren 11 cum that: 8 cum giai xong thi o yeu nhat luon >= 0.46; hai cum
    -- bi tu choi co o 0.06 va 0.10.
    --
    -- Ap cho MOI LUOT, khong rieng luot dau. Lan truoc toi de trong nhanh
    -- `pass_no == 1` va no khong nổ lan nao: bang reload di qua nhieu luot, va
    -- chinh cac luot sau moi la cho o yeu chui vao - mot bang bicycles bam 0.73
    -- o luot 1 roi 0.34 o luot 2 va 0.08 o luot sau, ca cum hong.
    --
    -- Neu loc xong khong con o nao thi vong lap tu dung va bam VERIFY, dung y
    -- nghia "bam verify khi khong con anh nao khop".
    if #dets > 0 then
        local floor = (pass_no == 1) and CFG.ANSWER_MIN_CONF
                                      or CFG.LATER_PASS_MIN_CONF
        local kept = {}
        for i = 1, #dets do
            local c = tonumber(dets[i].confidence) or 0
            if c >= floor then
                kept[#kept + 1] = dets[i]
            else
                LOG(string.format("   bo o %s (%.2f < %.2f, doan cuu vot)",
                    tostring(dets[i].cell), c, floor))
            end
        end
        dets = kept
    end

    -- Chup lai de lay van tay cac o TRUOC khi bam.
    local shot = grab_screen()
    local fresh = 0
    for i = 1, #dets do
        local d = dets[i]
        -- O da co dau tich thi DUNG bam lai: bam lan hai la BO CHON.
        --
        -- Cho nay truoc day so van tay anh o TRUOC khi bam voi van tay luot sau.
        -- Nhung bam xong reCAPTCHA ve dau tich va thu nho anh, nen van tay LUON
        -- khac va dieu kien khong bao gio dung - chay 0 lan tren 81 vong.
        --
        -- He qua tren bang KHONG thay anh moi: luot sau nhan lai dung vat the
        -- do, bam lan nua thanh BO CHON, roi luot sau nua lai chon... khong bao
        -- gio het o nen khong bao gio bam duoc VERIFY.
        --
        -- Nhin dau tich thi dung han: no la trang thai THAT cua o, khong phu
        -- thuoc anh co doi hay khong.
        if da_chon(shot, last_grid, d.cell) then
            LOG("   o " .. tostring(d.cell) .. " da co dau tich, bo qua")
            goto continue
        end
        tapped_sig[d.cell] = tile_sig(shot, d)
        fresh = fresh + 1
        -- Bam le tam o mot chut. Bam dung tam hinh hoc cua ca 16 o, lan nao
        -- cung chinh xac tuyet doi tung pixel, la dau hieu may moc ro rang
        -- nhat ma reCAPTCHA cham diem.
        local x, y = math.floor(d.center.x + 0.5), math.floor(d.center.y + 0.5)
        if d.bbox then
            -- math.random cua Lua 5.3 chi nhan so nguyen, ma be rong o la so
            -- thuc -> phai lam tron truoc, khong la no nem loi.
            local w = math.max(math.floor((d.bbox.x2 - d.bbox.x1) * 0.3), 1)
            local h = math.max(math.floor((d.bbox.y2 - d.bbox.y1) * 0.3), 1)
            x = math.floor(d.center.x + rnd(-w, w) + 0.5)
            y = math.floor(d.center.y + rnd(-h, h) + 0.5)
        end
        LOG(string.format("   bam o %s (r%sc%s) %s %.2f -> (%d,%d)",
            tostring(d.cell), tostring(d.row), tostring(d.column),
            tostring(d.label), d.confidence or 0, x, y))
        if fresh == 1 then
            -- Nguoi ta doc de bai va quet mat qua ca bang truoc khi cham o dau
            -- tien; bang cang nhieu o phai tim thi cang lau.
            sys.msleep(rnd(CFG.LOOK_MIN, CFG.LOOK_MAX) + #dets * CFG.LOOK_PER_CELL)
        end
        do_tap(x, y)
        local gap = rnd(CFG.TAP_GAP_MIN, CFG.TAP_GAP_MAX)
        if rnd(1, 100) <= CFG.HESITATE_CHANCE then
            gap = gap + rnd(CFG.HESITATE_MIN, CFG.HESITATE_MAX)
        end
        sys.msleep(gap)
        ::continue::
    end
    shot:destroy()
    -- Tra ve so o MOI bam duoc. Luot nao khong them o nao thi vong lap dung,
    -- neu tra ve #dets thi no cu thay "van con o" va chay het so luot.
    return fresh
end

--- Tra ve "solved" | "retry" | "stop"
local function one_round(round)
    local probe = grab_screen()
    local probe_lines = ocr_lines(probe)
    probe:destroy()
    if not captcha_on_screen(probe_lines) then return "solved" end

    tapped_sig = {}
    local reload = is_reload_variant(probe_lines)
    -- Luon de server tu chon cach doc bang. Client KHONG doan duoc, va doan sai
    -- that: tu tin "reload thi soi tung o" hoa ra sai, vi co bang ghi
    -- "Select all images with a bus" (chu reload) ma lai la luoi 4x4 - o do xe
    -- buyt trai qua 4 o, doc ca bang ra dung [5,6,9,10] con soi tung o chi ra
    -- [6], mat 3 o. Server thay kich thuoc luoi that nen no moi biet.
    local strategy = "auto"
    if reload then
        LOG("   loai RELOAD (anh thay moi sau moi cu bam)")
        if CFG.TRANH_RELOAD and reload_skips < CFG.TRANH_RELOAD_MAX then
            -- Chua co luoi o day (server moi la ben tinh ra luoi), nen suy vi
            -- tri icon reload tu HANG NUT: no luon nam sat le trai cua hang do,
            -- khoang 8.5% be rong man hinh. Do tren log that: cac cu bam reload
            -- truoc day roi vao x = 58..70 tren man 750px.
            local _, by = find_button(probe_lines, screen.height())
            if by then
                reload_skips = reload_skips + 1
                local rx = math.floor(screen.width() * 0.085 + rnd(-5, 5) + 0.5)
                local ry = math.floor(by + rnd(-4, 4) + 0.5)
                LOG(string.format("   bang reload chi dat 4%% (lien mach 9%%)"
                    .. " -> doi bang, lan %d/%d",
                    reload_skips, CFG.TRANH_RELOAD_MAX))
                do_tap(rx, ry)
                sys.msleep(CFG.AFTER_VERIFY)
                return "retry"
            end
        end
    end

    local passes = reload and CFG.RELOAD_MAX_PASSES or 1
    local total_tapped = 0
    -- Phan biet "server khong doc ra o nao" voi "co doc ra nhung minh tu bo".
    -- Gop chung mot dong log lam bao cao dem nham: 32 dong "khong doc duoc o
    -- nao" hoa ra chi co 11 la that, 21 con lai la tu bo qua.
    local skipped = false
    for pass_no = 1, passes do
        local tapped = answer_board(round, pass_no, strategy)
        if tapped == "gone" then return "solved" end
        if tapped == nil then return "retry" end
        if tapped == "unsupported" then break end
        -- Cau tra loi khong dang tin: chua bam gi ca, di thang toi nhanh reload.
        if tapped == "distrust" then
            total_tapped = 0
            skipped = true
            break
        end
        if tapped == 0 then break end
        total_tapped = total_tapped + tapped
        -- Anh moi phai ve xong roi moi doc lai, khong la doc trung anh cu.
        if reload then
            wait_until_still(last_grid, CFG.RELOAD_SETTLE_MAX)
        else
            sys.msleep(CFG.AFTER_TAPS)
        end
        if not reload then break end
    end

    -- Doc lai man hinh: sau khi chon o, nut SKIP da doi thanh VERIFY.
    local img2 = grab_screen()
    local lines2 = ocr_lines(img2)
    img2:destroy()

    local bx, by, label = find_button(lines2, SCREEN_H)
    if not bx or not label then
        LOG("   khong thay nut VERIFY/SKIP")
        return "retry"
    end
    -- Khong chon duoc o nao: DUNG bam VERIFY. reCAPTCHA cham theo CUM bang, nen
    -- nop phieu trang vua chac chan thua vong nay vua dot luon ca cum dang lam.
    -- Bam nut reload thi chi doi sang bang khac va khong mat gi - mot lan chay
    -- da ngoi 28 vong lien tiep tren cung mot bang bicycles theo kieu cu.
    if total_tapped == 0 then
        empty_streak = empty_streak + 1
        local g = last_grid
        if empty_streak <= CFG.EMPTY_RELOAD_MAX and g and g.x and g.width then
            -- Ba icon (reload, audio, info) nam duoi luoi, thang hang voi nut
            -- VERIFY. Suy tu luoi chu khong cung hoa toa do, vi luoi doi cho
            -- theo tung may: icon dau cach le trai luoi khoang 7.5% be rong.
            local rx = math.floor(g.x + g.width * 0.075 + rnd(-6, 6) + 0.5)
            local ry = math.floor(by + rnd(-4, 4) + 0.5)
            LOG("   " .. (skipped and "bo qua bang nay" or "khong doc duoc o nao")
                .. " -> bam RELOAD doi bang",
                string.format("(%d,%d)", rx, ry))
            do_tap(rx, ry)
            sys.msleep(CFG.AFTER_VERIFY)
            return "retry"
        end
        -- Het han muc thi nop mot lan cho no di tiep, RO I DAT LAI BO DEM. Khong
        -- dat lai thi bo dem nam mai tren muc tran va tu do ve sau khong bao gio
        -- reload nua - dung mot bang bicycles da quay 37 vong nhu vay.
        LOG("   khong doc duoc o nao " .. empty_streak .. " bang lien tiep -> danh nop")
        empty_streak = 0
    else
        empty_streak = 0
    end

    local bxi = math.floor(bx + rnd(-12, 12) + 0.5)
    local byi = math.floor(by + rnd(-5, 5) + 0.5)
    LOG("   bam nut", label:upper(), string.format("(%d,%d)", bxi, byi))
    -- Ra soat lai mot nhip truoc khi nop, thay vi nop ngay khi cham xong o cuoi.
    sys.msleep(rnd(CFG.BEFORE_SUBMIT_MIN, CFG.BEFORE_SUBMIT_MAX))
    do_tap(bxi, byi)
    sys.msleep(CFG.AFTER_VERIFY)

    local img3 = grab_screen()
    local lines3 = ocr_lines(img3)

    -- reCAPTCHA tu noi cho biet cau tra loi vua roi sai: no in "Please try
    -- again." tren khung de bai moi. Ghi lai de biet ty le dung that su, khoi
    -- phai doan bang mat.
    local rejected = false
    -- Ba cach reCAPTCHA bao sai: "Please try again." (chon nham) va
    -- "Please select all matching images." (bam VERIFY khi chua chon het).
    for i = 1, #lines3 do
        -- Bo dau luon: cac cach noi tieng Viet trong NGU deu da bo dau, chi ha
        -- chu thuong thoi thi "Vui long thu lai" khong bao gio khop "thu lai".
        local t = bo_dau(lines3[i].text)
        -- Ba cach tu choi, va PHAI phan biet duoc ca ba: "thu lai" la tra loi
        -- sai, "chon tat ca hinh phu hop" la chon THIEU, "kiem tra hinh moi"
        -- la bang reload con anh khop. Gop chung lam mot thi mat huong sua.
        -- Nhu tren: cach 1 (tieng Anh) so tren chuoi CHUA bo dau, dung y het
        -- ban cu; cac cach sau moi so tren chuoi da bo dau.
        local goc = lines3[i].text:lower()
        local function co(nhom)
            local cachs = NGU[nhom]
            if goc:find(cachs[1], 1, true) then return true end
            for k = 2, #cachs do
                if t:find(cachs[k], 1, true) then return true end
            end
            return false
        end
        if co("thu_lai") then
            LOG("   >>> SAI (reCAPTCHA bao Please try again)")
            bao_phan_quyet("rejected", "Please try again")
            rejected = true
            break
        elseif co("chon_thieu") then
            LOG("   >>> SAI (reCAPTCHA bao Please select all matching images)")
            bao_phan_quyet("rejected", "Please select all matching images")
            rejected = true
            break
        elseif co("anh_moi") then
            -- Kieu reload: cac o vua bam da doi anh moi, phai xet tiep roi moi
            -- VERIFY. Bam VERIFY luc nay la tra loi thieu.
            LOG("   >>> SAI (reCAPTCHA bao Please also check the new images)")
            bao_phan_quyet("rejected", "Please also check the new images")
            rejected = true
            break
        end
    end
    if CFG.DEBUG_DIR then
        img3:save_to_jpeg_file(string.format("%sr%03d_b_after.jpg", CFG.DEBUG_DIR, round), 70)
        local joined = {}
        for i = 1, #lines3 do joined[#joined+1] = lines3[i].text end
        LOG("   sau khi bam: " .. table.concat(joined, " | "):sub(1, 260))
    end
    img3:destroy()
    stuck_streak = rejected and (stuck_streak + 1) or 0
    if not captcha_on_screen(lines3) then return "solved" end

    return "retry"
end

-- ---------------------------------------------------------------- main
local triggers_used = 0

--- Cho captcha. Qua TRIGGER_AFTER ma chua thay thi tu bam nut goi no ra.
--- Tra ve true neu cuoi cung co captcha tren man hinh.
local function wait_for_captcha()
    local waited, since_trigger = 0, 0
    local announced = false
    while waited < CFG.WAIT_MAX do
        local probe = grab_screen()
        local seen = captcha_on_screen(ocr_lines(probe))
        probe:destroy()
        if seen then return true end

        if not announced then
            LOG("Chua thay captcha, dang cho...")
            announced = true
        end

        if CFG.AUTO_TRIGGER and since_trigger >= CFG.TRIGGER_AFTER
           and triggers_used < CFG.TRIGGER_MAX then
            triggers_used = triggers_used + 1
            if triggers_used == 1 then
                -- Lan dau nut con an duoc: bam thang cho nhanh.
                LOG(string.format("Tu bam nut goi captcha (lan %d/%d)",
                    triggers_used, CFG.TRIGGER_MAX))
                do_tap(CFG.TRIGGER_X, CFG.TRIGGER_Y)
                sys.msleep(2600)
                waited = waited + 2600
            else
                -- Giai xong mot captcha la nut 送信 bi khoa han. Bam tiep chi
                -- phi luot: phai mo lai app va nhap so moi. Truoc khi sua cho
                -- nay, mot phien da dot 15 luot goi ma khong ra captcha nao.
                LOG(string.format("Nut da khoa - mo lai app, nhap so ao (lan %d/%d)",
                    triggers_used, CFG.TRIGGER_MAX))
                if file.exists(CFG.RESET_SCRIPT) then
                    pcall(dofile, CFG.RESET_SCRIPT)
                else
                    LOG("   thieu " .. CFG.RESET_SCRIPT)
                end
                waited = waited + 30000
            end
            since_trigger = 0
        end

        sys.msleep(CFG.WAIT_EVERY)
        waited = waited + CFG.WAIT_EVERY
        since_trigger = since_trigger + CFG.WAIT_EVERY
    end
    return false
end

local function main()
    math.randomseed(sys.time())
    file.writes(CFG.LOG_PATH, "")

    LOG("=== BAT DAU ===")
    LOG("man hinh:", screen.size())
    register_device()

    local solves, round = 0, 0
    local target_solves = CFG.SOAK and CFG.SOAK_SOLVES or 1

    while solves < target_solves do
        if CFG.WAIT_FOR_CAPTCHA and not CFG.TEST_IMAGE then
            if not wait_for_captcha() then
                LOG("=== HET GIO CHO CAPTCHA, DUNG ===")
                break
            end
        end

        local solved = false
        for _ = 1, CFG.MAX_ROUNDS do
            round = round + 1
            LOG("--- vong " .. round .. " ---")
            local ok, verdict = pcall(one_round, round)
            if not ok then
                LOG("   loi runtime:", tostring(verdict))
                verdict = "retry"
            end

            if verdict == "solved" then
                -- Ca cum vua qua, nghia la MOI bang trong do da tra loi DUNG.
                -- Day la lan duy nhat ta biet chac tung o, nen day la nhan quy
                -- nhat ma he thong nay co the tu sinh ra.
                bao_phan_quyet("accepted", "")
                solves = solves + 1
                LOG(string.format("=== GIAI THANH CONG (lan %d/%d, tong %d vong) ===",
                    solves, target_solves, round))
                solved = true
                break
            elseif verdict == "stop" then
                LOG("=== DUNG ===")
                return
            end

            -- Khi thu tren anh tinh thi vong sau van doc dung anh do, chay them
            -- chi lam ban log chu khong bao gio "giai xong" duoc.
            if CFG.TEST_IMAGE then
                LOG("=== CHAY THU XONG (1 vong) ===")
                return
            end
            sys.msleep(rnd(CFG.AFTER_REJECT_MIN, CFG.AFTER_REJECT_MAX))
        end

        if not solved then
            LOG("=== HET " .. CFG.MAX_ROUNDS .. " VONG MA CHUA GIAI DUOC ===")
        end
        -- Nghi giua hai phien chi co y nghia khi con phien sau. O che do mot
        -- lan (script dang ky goi vao), nghi 20-60s la bat quy trinh dung im
        -- vo ich ngay sau khi da giai xong.
        if not CFG.SOAK or CFG.TEST_IMAGE then break end
        local cool = rnd(CFG.AFTER_SESSION_MIN, CFG.AFTER_SESSION_MAX)
        LOG(string.format("   nghi %.0fs truoc phien sau", cool / 1000))
        sys.msleep(cool)
        if triggers_used >= CFG.TRIGGER_MAX then
            LOG("=== HET LUOT BAM GOI CAPTCHA, DUNG ===")
            break
        end
        sys.msleep(1500)
    end

    LOG(string.format("=== KET THUC: giai duoc %d lan / %d vong / %d lan goi ===",
        solves, round, triggers_used))

    -- Giai phong RAM ngay tai day: hang chuc vong vua qua la hang chuc lan
    -- chup man hinh + OCR (du img:destroy() da goi ngay sau moi lan, userdata
    -- van cho GC don don). May nay RAM von da can (xem ghi chu Backup_RRS o
    -- AEON_PHONEJP.lua ve uptime dai + RAM trong it) nen chu dong don luon
    -- thay vi de GC tu quyet dinh luc nao don, ngay truoc khi AEON_PHONEJP.lua
    -- mo lai app.
    collectgarbage("collect")

    -- Bao ket qua ra ngoai cho script goi minh (vi du AEON_PHONEJP.lua) biet
    -- co nen di tiep hay phai cho nguoi giai tay. dofile khong tra ve duoc gia
    -- tri tu day nen dung bien toan cuc.
    _G.CAPTCHA_RESULT = {
        solved = solves,
        rounds = round,
        ok     = solves > 0,
    }
end

main()
