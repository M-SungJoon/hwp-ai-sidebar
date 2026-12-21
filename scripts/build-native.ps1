$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$binDir = Join-Path $root "bin"
New-Item -ItemType Directory -Force -Path $binDir | Out-Null

# 32-bit csc를 우선 탐색하되(32비트 한글과 COM 호환성 안정), 없으면 64-bit csc 사용. AnyCPU로 빌드하여 32/64비트 모두 대응.
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) {
    $csc = "C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe"
}
if (-not (Test-Path $csc)) {
    throw ".NET Framework csc.exe를 찾을 수 없습니다."
}

Write-Host "[1/2] HwpBridge.cs 컴파일 중..."
& $csc /nologo /utf8output /codepage:65001 /target:exe /platform:anycpu /optimize+ `
    /out:"$binDir\hwp-bridge.exe" `
    /reference:Microsoft.CSharp.dll `
    /reference:System.Core.dll `
    /reference:System.Web.Extensions.dll `
    "$root\native\HwpBridge.cs"
if ($LASTEXITCODE -ne 0) { throw "HwpBridge 컴파일 실패" }

Write-Host "[2/2] HwpDocker.cs 컴파일 중..."
& $csc /nologo /utf8output /codepage:65001 /target:winexe /platform:anycpu /optimize+ `
    /out:"$binDir\hwp-dock.exe" `
    /reference:System.Core.dll `
    /reference:System.Drawing.dll `
    /reference:System.Windows.Forms.dll `
    /reference:System.Web.Extensions.dll `
    "$root\native\HwpDocker.cs"
if ($LASTEXITCODE -ne 0) { throw "HwpDocker 컴파일 실패" }

Write-Host "네이티브 바이너리 빌드 완료:"
Get-ChildItem "$binDir\*.exe" | Select-Object Name, Length, LastWriteTime | Format-Table -AutoSize
