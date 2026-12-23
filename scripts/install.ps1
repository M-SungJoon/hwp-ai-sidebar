<#
  한글 AI 검토 사이드바 (hwp-ai-sidebar) 원클릭 설치 스크립트
  실행: irm https://raw.githubusercontent.com/M-SungJoon/hwp-ai-sidebar/main/scripts/install.ps1 | iex
  선택 환경변수:
    HWP_SIDEBAR_VERYSILENT=1  설치 진행 창 숨김
    HWP_SIDEBAR_NO_LAUNCH=1   설치 후 자동 실행 건너뜀
    HWP_SIDEBAR_DRY_RUN=1     다운로드·설치 없이 최신 릴리스와 환경만 점검
#>

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = if ($env:HWP_SIDEBAR_GITHUB_REPO) { $env:HWP_SIDEBAR_GITHUB_REPO.Trim() } else { "M-SungJoon/hwp-ai-sidebar" }
$InstallDir = Join-Path $env:LOCALAPPDATA "HwpAiSidebar\app"
$DataDir = Join-Path $env:LOCALAPPDATA "HwpAiSidebar\data"
$DryRun = $env:HWP_SIDEBAR_DRY_RUN -eq "1"
$NoLaunch = $env:HWP_SIDEBAR_NO_LAUNCH -eq "1"
$VerySilent = $env:HWP_SIDEBAR_VERYSILENT -eq "1"

Write-Host "=== 한글 AI 검토 사이드바 설치 ($Repo) ===" -ForegroundColor Cyan

if ($env:OS -ne "Windows_NT") {
    throw "이 프로그램은 Windows(한컴오피스 한글) 환경에서만 설치할 수 있습니다."
}

# 1. 최신 GitHub Release 조회 (API 한도 초과 시 웹 리디렉션 자동 폴백)
Write-Host "[1/4] 최신 릴리스 확인 중..."
$tagName = ""
$assetName = ""
$downloadUrl = ""
$sumsUrl = ""
$sizeMB = $null

try {
    $apiUrl = "https://api.github.com/repos/$Repo/releases/latest"
    $headers = @{
        "Accept"     = "application/vnd.github+json"
        "User-Agent" = "hwp-ai-sidebar-installer"
    }
    $release = Invoke-RestMethod -Uri $apiUrl -Headers $headers -TimeoutSec 15
    $tagName = [string]$release.tag_name
    $asset = $release.assets | Where-Object { $_.name -like "HwpAiSidebar-Setup-*.exe" } | Select-Object -First 1
    if (-not $asset) {
        $asset = $release.assets | Where-Object { $_.name -like "*.exe" } | Select-Object -First 1
    }
    if ($asset -and $asset.browser_download_url) {
        $assetName = [string]$asset.name
        $downloadUrl = [string]$asset.browser_download_url
        if ($asset.size) { $sizeMB = [math]::Round(([double]$asset.size / 1MB), 2) }
    }
    $sumsAsset = $release.assets | Where-Object { $_.name -eq "SHA256SUMS.txt" } | Select-Object -First 1
    if ($sumsAsset -and $sumsAsset.browser_download_url) {
        $sumsUrl = [string]$sumsAsset.browser_download_url
    }
} catch {
    # 사내 공용 IP 등에서 GitHub API rate limit 발생 시 웹 리디렉션으로 최신 태그 해석
    Write-Host "  (GitHub API 제한 감지 — 웹 릴리스 주소로 자동 전환합니다)" -ForegroundColor DarkYellow
    $req = [System.Net.HttpWebRequest]::Create("https://github.com/$Repo/releases/latest")
    $req.Method = "HEAD"
    $req.AllowAutoRedirect = $false
    $req.UserAgent = "hwp-ai-sidebar-installer"
    $req.Timeout = 15000
    $resp = $req.GetResponse()
    try {
        $loc = $resp.Headers["Location"]
    } finally {
        $resp.Close()
    }
    if ($loc -and $loc -match "/releases/tag/([^/?#]+)") {
        $tagName = $Matches[1]
        $verPart = if ($tagName -match "^[vV]") { $tagName } else { "v$tagName" }
        $assetName = "HwpAiSidebar-Setup-$verPart.exe"
        $downloadUrl = "https://github.com/$Repo/releases/download/$tagName/$assetName"
        $sumsUrl = "https://github.com/$Repo/releases/download/$tagName/SHA256SUMS.txt"
    } else {
        throw "최신 릴리스 태그를 확인할 수 없습니다. https://github.com/$Repo/releases 에서 직접 설치해 주세요."
    }
}

if (-not $downloadUrl -or -not $assetName) {
    throw "최신 릴리스($tagName)에서 Setup.exe 파일을 찾을 수 없습니다. https://github.com/$Repo/releases 에서 직접 확인해 주세요."
}

$uri = [Uri]$downloadUrl
$allowedHosts = @("github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com")
if ($uri.Scheme -ne "https" -or ($allowedHosts -notcontains $uri.Host.ToLowerInvariant())) {
    throw "허용되지 않은 다운로드 주소입니다: $downloadUrl"
}

$sizeLabel = if ($sizeMB) { ", ${sizeMB}MB" } else { "" }
Write-Host "  최신 버전: $tagName ($assetName$sizeLabel)"

if (-not $DryRun) {
    # 2. 설치 파일 다운로드 및 무결성 검증
    $tmpPath = Join-Path $env:TEMP $assetName
    Write-Host "[2/4] 설치 파일 다운로드 중..."
    Invoke-WebRequest -Uri $downloadUrl -OutFile $tmpPath -Headers @{ "User-Agent" = "hwp-ai-sidebar-installer" } -UseBasicParsing

    try {
        # PE 실행 파일 헤더("MZ") 검증
        $bytes = [System.IO.File]::ReadAllBytes($tmpPath)
        if ($bytes.Length -lt 1024 -or $bytes[0] -ne 0x4D -or $bytes[1] -ne 0x5A) {
            throw "다운로드한 파일이 올바른 Windows 설치 실행 파일이 아닙니다."
        }

        # SHA256SUMS.txt로 해시 검증 (확인할 수 없으면 설치하지 않음)
        $expectedHash = ""
        if ($sumsUrl) {
            $sumsPath = "$tmpPath.sha256"
            try {
                Invoke-WebRequest -Uri $sumsUrl -OutFile $sumsPath -Headers @{ "User-Agent" = "hwp-ai-sidebar-installer" } -UseBasicParsing -TimeoutSec 15
                foreach ($line in [System.IO.File]::ReadAllLines($sumsPath)) {
                    if ($line -match "^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$" -and $Matches[2] -eq $assetName) {
                        $expectedHash = $Matches[1].ToLowerInvariant()
                        break
                    }
                }
            } catch {
                Write-Host "  체크섬 파일을 받지 못했습니다: $($_.Exception.Message)" -ForegroundColor DarkYellow
            } finally {
                Remove-Item -LiteralPath $sumsPath -Force -ErrorAction SilentlyContinue
            }
        }
        if (-not $expectedHash) {
            throw "설치 파일의 체크섬(SHA-256)을 확인할 수 없어 설치를 중단했습니다. 잠시 후 다시 시도하거나 https://github.com/$Repo/releases 에서 직접 받아 주세요."
        }
        $actualHash = (Get-FileHash -LiteralPath $tmpPath -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actualHash -ne $expectedHash) {
            throw "SHA-256 무결성 검증 실패 (expected=$expectedHash, actual=$actualHash)"
        }
        Write-Host "  SHA-256 무결성 검증 통과" -ForegroundColor Green

        # 3. 무인 설치 실행 (관리자 권한 불필요)
        Write-Host "[3/4] 프로그램 설치 중 ($InstallDir)..."
        $silentFlag = if ($VerySilent) { "/VERYSILENT" } else { "/SILENT" }
        $proc = Start-Process -FilePath $tmpPath -ArgumentList @($silentFlag, "/SUPPRESSMSGBOXES", "/NORESTART", "/CLOSEAPPLICATIONS") -Wait -PassThru
        if ($proc.ExitCode -ne 0) {
            throw "설치 프로그램이 오류 코드 $($proc.ExitCode)로 종료되었습니다."
        }
        Write-Host "  설치 완료!" -ForegroundColor Green
    } finally {
        if (Test-Path $tmpPath) {
            Remove-Item -Path $tmpPath -Force -ErrorAction SilentlyContinue
        }
    }
} else {
    Write-Host "[2/4] DRY_RUN 모드: 다운로드 건너뜀"
    Write-Host "[3/4] DRY_RUN 모드: 설치 건너뜀"
}

# 4. AI CLI / 데스크톱 앱 환경 점검
Write-Host "[4/4] AI 앱 · CLI 설치 상태 점검 중..."
function Find-AiCliPath {
    param([string]$Cmd)
    $cmdInfo = Get-Command $Cmd -ErrorAction SilentlyContinue
    if ($cmdInfo) { return $cmdInfo.Source }
    if ($Cmd -eq "codex") {
        $npmCmd = Join-Path $env:APPDATA "npm\codex.cmd"
        if (Test-Path $npmCmd) { return $npmCmd }
        $pkgKeys = Get-ItemProperty -Path "HKCU:\Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages\OpenAI.Codex_*" -ErrorAction SilentlyContinue
        foreach ($p in ($pkgKeys | Sort-Object PSChildName -Descending)) {
            $exe = Join-Path $p.PackageRootFolder "app\resources\codex.exe"
            if (Test-Path $exe) { return "$exe (Codex 앱 내장)" }
        }
    } elseif ($Cmd -eq "claude") {
        $localBin = Join-Path $env:USERPROFILE ".local\bin\claude.exe"
        if (Test-Path $localBin) { return $localBin }
        $npmCmd = Join-Path $env:APPDATA "npm\claude.cmd"
        if (Test-Path $npmCmd) { return $npmCmd }
        $desktopDir = Join-Path $env:APPDATA "Claude\claude-code"
        if (Test-Path $desktopDir) {
            $sub = Get-ChildItem $desktopDir -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending
            foreach ($d in $sub) {
                # 앱 버전에 따라 <버전>\claude.exe 또는 <버전>\<해시>\claude.exe
                $exe = Get-Item (Join-Path $d.FullName "claude.exe"), (Join-Path $d.FullName "*\claude.exe") -ErrorAction SilentlyContinue | Select-Object -First 1
                if ($exe) { return "$($exe.FullName) (Claude 앱 내장)" }
            }
        }
    } elseif ($Cmd -eq "agy") {
        foreach ($cand in @(
            (Join-Path $env:LOCALAPPDATA "agy\bin\agy.exe"),
            (Join-Path $env:USERPROFILE ".gemini\bin\agy.exe"),
            (Join-Path $env:USERPROFILE ".local\bin\agy.exe")
        )) {
            if (Test-Path $cand) { return $cand }
        }
    }
    return $null
}

$cliChecks = @(
    @{ Name = "Codex (ChatGPT 구독)"; Cmd = "codex"; Login = "Codex 앱 로그인 또는 codex login" },
    @{ Name = "Claude Code (Claude 구독)"; Cmd = "claude"; Login = "claude auth login" },
    @{ Name = "Gemini (Antigravity)"; Cmd = "agy"; Login = "agy 실행 후 Google 로그인" }
)
$foundClis = @()
foreach ($c in $cliChecks) {
    $resolved = Find-AiCliPath -Cmd $c.Cmd
    if ($resolved) {
        $foundClis += $c.Name
        Write-Host "  [OK] $($c.Name): $resolved" -ForegroundColor Green
    } else {
        Write-Host "  [--] $($c.Name): 미설치 (사용 시 '$($c.Login)')" -ForegroundColor DarkGray
    }
}

Write-Host ""
Write-Host "=== 설치 및 점검 완료 ===" -ForegroundColor Cyan
Write-Host "설치 위치: $InstallDir"
Write-Host "데이터/백업: $DataDir"
if ($foundClis.Count -eq 0) {
    Write-Host ""
    Write-Host "[안내] 설치된 AI 앱/CLI가 아직 없습니다. 아래 중 사용할 1개를 설치·로그인해 주세요:" -ForegroundColor Yellow
    Write-Host "  - Codex (ChatGPT 구독): Windows Codex 앱 설치·로그인 또는 npm install -g @openai/codex && codex login"
    Write-Host "  - Claude (Claude 구독): claude auth login"
    Write-Host "  - Gemini (Antigravity): agy 실행 후 Google 로그인"
}

if (-not $DryRun -and -not $NoLaunch) {
    $nodeExe = Join-Path $InstallDir "runtime\node\node.exe"
    if (Test-Path $nodeExe) {
        Write-Host "사이드바를 실행합니다..."
        Start-Process -FilePath $nodeExe -ArgumentList "src\launcher.mjs","--background" -WorkingDirectory $InstallDir -WindowStyle Minimized
    }
}
