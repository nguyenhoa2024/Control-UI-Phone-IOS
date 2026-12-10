/**
 * services/xtouch/command-registry.js
 * -----------------------------------------------------------------------------
 * CommandRegistry — WHITELIST lệnh cho Control All (nguồn duy nhất).
 * supported=true: đã map API/Lua THẬT (đã xác minh trên TouchSprite). false: chưa có API.
 */
'use strict';

const COMMANDS = [
  // Screen / info
  { id: 'screenshot', label: 'Chụp màn', cat: 'screen', supported: true },
  { id: 'deviceinfo', label: 'Thông tin máy', cat: 'screen', supported: true },
  // Clipboard
  { id: 'clipboard.get', label: 'Đọc clipboard', cat: 'clipboard', supported: true },
  { id: 'clipboard.set', label: 'Ghi clipboard', cat: 'clipboard', supported: true, payload: ['text'] },
  { id: 'clipboard.clear', label: 'Xoá clipboard', cat: 'clipboard', supported: true },
  // Input / script
  { id: 'text.input', label: 'Gõ text', cat: 'input', supported: true, payload: ['text'] },
  { id: 'script.run', label: 'Chạy Lua', cat: 'script', supported: true, payload: ['code'] },
  // hidden: gọi được qua API nhưng KHÔNG hiện thành nút riêng — vào bằng hộp "Chạy Lua"
  { id: 'script.runFile', label: 'Chạy file Lua', cat: 'script', supported: true, payload: ['path'], hidden: true },
  { id: 'script.pushFile', label: 'Gửi file Lua', cat: 'script', supported: true, payload: ['path'], hidden: true },
  { id: 'script.stop', label: 'Dừng script', cat: 'script', supported: true },
  // Navigation / system  (đã xác minh device.*/sys.*)
  { id: 'navigation.home', label: 'Home', cat: 'nav', supported: true },
  { id: 'navigation.appSwitcher', label: 'App Switcher', cat: 'nav', supported: true },
  { id: 'navigation.back', label: 'Back', cat: 'nav', supported: false }, // iOS không có phím back
  { id: 'power.lock', label: 'Khoá màn', cat: 'power', supported: true },
  { id: 'power.wake', label: 'Mở khoá', cat: 'power', supported: true },
  { id: 'power.restart', label: 'Restart', cat: 'power', supported: true, danger: true },
  { id: 'power.respring', label: 'Respring', cat: 'power', supported: true, danger: true },
  { id: 'volume.up', label: 'Volume +', cat: 'power', supported: true },
  { id: 'volume.down', label: 'Volume −', cat: 'power', supported: true },
  { id: 'device.vibrate', label: 'Rung', cat: 'power', supported: true },
  // Device toggles (device.*)
  { id: 'device.flashOn', label: 'Đèn pin Bật', cat: 'device', supported: true },
  { id: 'device.flashOff', label: 'Đèn pin Tắt', cat: 'device', supported: true },
  { id: 'device.wifiOn', label: 'WiFi Bật', cat: 'device', supported: true },
  { id: 'device.wifiOff', label: 'WiFi Tắt', cat: 'device', supported: true },
  { id: 'device.airplaneOn', label: 'Máy bay Bật', cat: 'device', supported: true },
  { id: 'device.airplaneOff', label: 'Máy bay Tắt', cat: 'device', supported: true },
  { id: 'device.bluetoothOn', label: 'BT Bật', cat: 'device', supported: true },
  { id: 'device.bluetoothOff', label: 'BT Tắt', cat: 'device', supported: true },
  { id: 'device.brightness', label: 'Độ sáng', cat: 'device', supported: true, payload: ['level'] },
  // Màn đen phần lớn là do iOS TỰ KHOÁ sau vài phút không ai chạm -> tắt hẳn cho máy chạy script
  { id: 'device.autolockOff', label: 'Tắt tự khoá màn', cat: 'device', supported: true },
  { id: 'device.autolockOn', label: 'Bật lại tự khoá (2 phút)', cat: 'device', supported: true },
  // Location  (gps.fake / gps.clear — đã xác minh)
  { id: 'location.set', label: 'Set Location', cat: 'location', supported: true, payload: ['lat', 'lng'] },
  { id: 'location.clear', label: 'Clear Location', cat: 'location', supported: true },
  // Dịch vụ định vị iOS (Cài đặt > Quyền riêng tư > Dịch vụ định vị). XXTouch không có hàm sẵn ->
  // ghi pref LocationServicesEnabledIn8.0 + khởi động lại locationd; đã xác minh bằng ảnh Cài đặt (iOS 15.8.5 & 16.1.2).
  { id: 'location.servicesOn', label: 'Bật định vị', cat: 'location', supported: true, timeout: 15000 },
  { id: 'location.servicesOff', label: 'Tắt định vị', cat: 'location', supported: true, timeout: 15000 },
  // Apps
  { id: 'app.list', label: 'DS app', cat: 'app', supported: true },
  { id: 'app.open', label: 'Mở app', cat: 'app', supported: true, payload: ['bundle'] },
  { id: 'app.close', label: 'Đóng app', cat: 'app', supported: true, payload: ['bundle'] },
  { id: 'app.clearData', label: 'Xoá data app', cat: 'app', supported: true, payload: ['bundle'], danger: true },
  // Chưa có API xác nhận
  { id: 'proxy.set', label: 'Set Proxy', cat: 'proxy', supported: false, payload: ['host', 'port', 'user', 'pass'] },
  { id: 'proxy.clear', label: 'Clear Proxy', cat: 'proxy', supported: false },
  { id: 'file.list', label: 'DS file', cat: 'file', supported: false },
  { id: 'file.upload', label: 'Upload file', cat: 'file', supported: false },
  { id: 'file.download', label: 'Download file', cat: 'file', supported: false },
];

const BY_ID = {};
COMMANDS.forEach((c) => { BY_ID[c.id] = c; });

function list() { return COMMANDS; }
function get(id) { return BY_ID[id] || null; }
function isSupported(id) { return !!(BY_ID[id] && BY_ID[id].supported); }

module.exports = { list, get, isSupported, COMMANDS };
