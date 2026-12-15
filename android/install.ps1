# 데스크 키오스크 앱을 토스 프론트(LineageOS)에 무선으로 설치/업데이트
# 사용법 (PowerShell):
#   처음 한 번 (무선 디버깅 페어링):  .\install.ps1 -Pair 192.168.0.50:37123 -Code 123456 -Ip 192.168.0.50:41234
#   그다음부터:                        .\install.ps1 -Ip 192.168.0.50:41234
#   조용한 자동 업데이트까지 켜기:     .\install.ps1 -Ip 192.168.0.50:41234 -Owner
param(
  [Parameter(Mandatory = $true)][string]$Ip,   # 무선 디버깅 화면의 "IP 주소 및 포트"
  [string]$Pair,                               # "페어링 코드로 기기 페어링" 화면의 IP:포트
  [string]$Code,                               # 그 화면의 6자리 코드
  [switch]$Owner,                              # 앱을 기기 소유자로 지정 (묻지 않고 자동 업데이트, 홈 고정)
  [string]$Apk                                 # 직접 받은 APK 경로 (비우면 GitHub 최신 버전을 받음)
)
$ErrorActionPreference = 'Continue'  # adb가 경고를 stderr로 내보내도 멈추지 않게
$pkg = 'com.desk.kiosk'
if (-not (Get-Command adb -ErrorAction SilentlyContinue)) { throw 'adb가 없어요. Android platform-tools를 설치하세요.' }

if ($Pair) { adb pair $Pair $Code }
adb connect $Ip | Write-Host
$state = (adb -s $Ip get-state 2>$null)
if ($state -ne 'device') { throw "기기에 연결하지 못했어요 ($Ip). 기기의 무선 디버깅 화면을 켜 둔 채로 다시 해 보세요." }
Write-Host ('기기: ' + (adb -s $Ip shell getprop ro.product.model) + ' / 안드로이드 ' + (adb -s $Ip shell getprop ro.build.version.release) + ' / ' + (adb -s $Ip shell getprop ro.product.cpu.abi))

# 설치를 막는 정책이 있는지 확인
$restr = adb -s $Ip shell dumpsys user | Select-String -Pattern 'no_install' | ForEach-Object { $_.Line.Trim() }
if ($restr) { Write-Host "설치 제한 정책: $restr" -ForegroundColor Yellow }
$owners = adb -s $Ip shell dpm list-owners
Write-Host "기기 관리자: $owners"

if (-not $Apk) {
  $Apk = Join-Path $env:TEMP 'desk-kiosk.apk'
  Write-Host 'GitHub에서 최신 APK 받는 중…'
  Invoke-WebRequest -UseBasicParsing 'https://github.com/parkgh1102/desk-dashboard/releases/latest/download/desk-kiosk.apk' -OutFile $Apk
}
Write-Host '설치 중…'
adb -s $Ip install -r -g $Apk
if ($LASTEXITCODE -ne 0) { throw '설치 실패. 위 오류 메시지를 확인하세요.' }

adb -s $Ip shell pm grant $pkg android.permission.CAMERA 2>$null
adb -s $Ip shell pm grant $pkg android.permission.WRITE_SECURE_SETTINGS 2>$null   # 재부팅 뒤 무선 디버깅 다시 켜기 (원격 점검)
adb -s $Ip shell appops set $pkg REQUEST_INSTALL_PACKAGES allow 2>$null   # 앱 스스로 업데이트 허용
adb -s $Ip shell appops set $pkg SYSTEM_ALERT_WINDOW allow 2>$null        # 업데이트·재부팅 뒤 자동으로 다시 열기
adb -s $Ip shell cmd package set-home-activity "$pkg/.MainActivity" 2>$null
adb -s $Ip shell settings put global stay_on_while_plugged_in 7

if ($Owner) {
  adb -s $Ip shell dpm set-device-owner "$pkg/.AdminReceiver"
  if ($LASTEXITCODE -ne 0) { Write-Host '기기 소유자 지정 실패: 기기에 계정(구글 등)이 있으면 안 돼요. 계정을 지우고 다시 하거나, 그냥 두면 업데이트 때 확인 버튼만 한 번 누르면 돼요.' -ForegroundColor Yellow }
}
adb -s $Ip shell am start -n "$pkg/.MainActivity" | Out-Null
Write-Host '완료! 기기에서 데스크 키오스크가 열렸어요.' -ForegroundColor Green
