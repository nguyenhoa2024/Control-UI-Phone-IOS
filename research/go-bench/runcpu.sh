#!/bin/bash
cd "$(dirname "$0")"
SECS=$1; MULT=$2; NAME=$3; CMD=$4
CPU=$(powershell -NoProfile -Command "
\$j = Start-Job { param(\$c) & cmd /c \$c } -ArgumentList '$CMD'
\$s = @(); 1..12 | ForEach-Object { Start-Sleep -Milliseconds 900
  \$p = Get-Process -Name '$NAME' -ErrorAction SilentlyContinue
  if (\$p) { \$s += (\$p | Measure-Object -Property CPU -Sum).Sum } }
Wait-Job \$j | Out-Null; Receive-Job \$j
if (\$s.Count -gt 1) { Write-Output ('CPUSEC=' + [math]::Round((\$s[-1] - \$s[0]),2)) }
" 2>/dev/null)
echo "$CPU"
