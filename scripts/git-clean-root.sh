#!/usr/bin/env bash
# scripts/git-clean-root.sh
# -----------------------------------------------------------------------------
# VIẾT LẠI LỊCH SỬ GIT THÀNH MỘT MỐC GỐC SẠCH rồi ép đẩy lên GitHub.
#
# Vì sao cần: lần push đầu (2026-09-06) đã đẩy CẢ lịch sử cũ, trong đó có bản sao CSDL
# (database/backup/*.bak) và kho Lua (lua-files/**) kèm khoá API. Gỡ khỏi cây hiện tại
# KHÔNG xoá được quá khứ — phải thay toàn bộ lịch sử bằng một mốc mới chỉ chứa mã web.
#
# Chạy (Git Bash, tại thư mục dự án):   bash scripts/git-clean-root.sh
# An toàn: giữ bản sao nhánh cũ ở máy này là `backup-lich-su-cu` (KHÔNG push nhánh này).
# Sau khi chạy: nên ĐỔI khoá API ck_… (Settings → API Key → tạo lại) vì GitHub có thể còn
# giữ object cũ một thời gian trước khi dọn rác.
# -----------------------------------------------------------------------------
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -n "$(git status --porcelain)" ]; then
  echo "Cây làm việc chưa sạch — commit hoặc stash trước." >&2; exit 1
fi

OLD=$(git rev-parse master)
git branch -f backup-lich-su-cu master
echo "Đã sao lưu nhánh cũ: backup-lich-su-cu = ${OLD:0:7}"

git checkout -q --orphan clean-root
git add -A
git commit -q -m "Mốc khởi đầu sạch: chỉ mã web (không DB, không lua-files, không backup, không cài đặt vận hành)

Lịch sử trước đây có bản sao CSDL và kho Lua nên được thay bằng một mốc gốc mới.
Dữ liệu vận hành (database/*.db, lua-files/, backups/, logs/, .env, reg-settings.json,
lua-meta.json) do .gitignore loại trừ — cài mới sẽ tự sinh."
git branch -M clean-root master
git push --force origin master

echo
echo "=== Kiểm chứng ==="
echo "commit trên master: $(git rev-list --count master) (mong đợi 1)"
echo "remote = local: $([ "$(git ls-remote --heads origin master | cut -f1)" = "$(git rev-parse master)" ] && echo CÓ || echo KHÔNG)"
echo "file dữ liệu trong cây:"
git ls-tree -r --name-only master | grep -iE '\.db|\.bak|backup/|lua-files/|reg-settings\.json|lua-meta|\.env$' || echo "(không có)"
echo "tổng file: $(git ls-tree -r --name-only master | wc -l)"
echo
echo "Xong. Nhánh cũ vẫn ở máy này: backup-lich-su-cu (xoá khi chắc chắn: git branch -D backup-lich-su-cu)"
