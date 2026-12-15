# 사무실 단말기(토스 프론트)에 무선 디버깅으로 다시 연결
# 포트는 켤 때마다 바뀌지만, 같은 와이파이에서 기기가 스스로 알리는 주소(mdns)를 찾아 연결해요.
# 사용법 (PowerShell):  .\connect.ps1
$ErrorActionPreference = 'Continue'
$found = adb mdns services | Select-String '_adb-tls-connect' | ForEach-Object { ($_.Line -split '\s+')[2] }
if (-not $found) { Write-Host '찾은 단말기가 없어요. 단말기의 무선 디버깅이 켜져 있는지, 같은 와이파이인지 확인하세요.' -ForegroundColor Yellow; exit 1 }
foreach ($a in $found) {
  adb connect $a | Out-Null
  $name = adb -s $a shell "am start -W -n com.desk.kiosk/.MainActivity >/dev/null 2>&1; getprop net.hostname" 2>$null
  Write-Host ("연결됨: " + $a)
}
adb devices -l
