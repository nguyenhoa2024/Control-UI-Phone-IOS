#!/bin/bash
# Do CPU thuc su tieu ton cho CUNG mot khoi luong viec
cd "$(dirname "$0")"
SECS=$1; MULT=$2
run() {
  local name=$1; shift
  local t0=$(date +%s%N)
  # chay va lay tong thoi gian CPU cua tien trinh do
  powershell -NoProfile -Command "
    \$sw=[Diagnostics.Stopwatch]::StartNew()
    \$p = Start-Process -FilePath '$1' -ArgumentList '$2','$3' -PassThru -NoNewWindow -RedirectStandardOutput 'out_$name.json'
    \$p.WaitForExit()
    \$cpu = \$p.TotalProcessorTime.TotalSeconds
    Write-Output ('CPU_GIAY=' + [math]::Round(\$cpu,2) + ' TUONG_GIAY=' + [math]::Round(\$sw.Elapsed.TotalSeconds,2))
  " 2>/dev/null
}
echo "  -- GO --"
run go "./gobench.exe" "$SECS" "$MULT" | sed 's/^/    /'
node fmt.js < out_go.json 2>/dev/null | sed 's/^/  /'
sleep 2
echo "  -- NODE --"
run node "node" "nodebench.js" "$SECS $MULT" | sed 's/^/    /'
node fmt.js < out_node.json 2>/dev/null | sed 's/^/  /'
