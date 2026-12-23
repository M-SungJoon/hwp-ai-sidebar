[CmdletBinding()]
param(
    [string]$Version = "",
    [string]$GithubRepo = "",
    [string]$NodeVersion = "22.14.0",
    [switch]$SkipInstaller,
    [switch]$SkipPortableZip,
    [switch]$UseSystemNodeExe
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$Root = Split-Path -Parent $PSScriptRoot
$DistDir = Join-Path $Root "dist"
$CacheDir = Join-Path $DistDir "cache"
$StagePortable = Join-Path $DistDir "stage-portable"
$StageInstaller = Join-Path $DistDir "stage-installer"
$PkgPath = Join-Path $Root "package.json"

$pkg = Get-Content -Path $PkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($Version)) {
    $Version = [string]$pkg.version
}
$Version = $Version.Trim().TrimStart('v', 'V')
if ([string]::IsNullOrWhiteSpace($Version)) {
    throw "버전 정보를 package.json에서 읽을 수 없습니다."
}

if ([string]::IsNullOrWhiteSpace($GithubRepo)) {
    if (-not [string]::IsNullOrWhiteSpace($env:GITHUB_REPOSITORY)) {
        $GithubRepo = $env:GITHUB_REPOSITORY.Trim()
    } elseif ($pkg.repository) {
        if ($pkg.repository -is [string]) {
            $GithubRepo = $pkg.repository.Trim()
        } elseif ($pkg.repository.url) {
            $GithubRepo = [string]$pkg.repository.url
        }
    }
}

Write-Host "=== HWP AI Sidebar Release Build (v$Version) ===" -ForegroundColor Cyan
if ($GithubRepo) {
    Write-Host "GitHub Repo: $GithubRepo"
}

New-Item -ItemType Directory -Force -Path $DistDir, $CacheDir | Out-Null

# Clean staging directories
foreach ($d in @($StagePortable, $StageInstaller)) {
    if (Test-Path $d) {
        Remove-Item -Path $d -Recurse -Force
    }
}
New-Item -ItemType Directory -Force -Path $StagePortable | Out-Null

function Copy-SafeTree {
    param(
        [string]$Source,
        [string]$Destination,
        [string[]]$ExcludeDirs = @()
    )
    New-Item -ItemType Directory -Force -Path $Destination | Out-Null
    $args = @($Source, $Destination, "/E", "/NFL", "/NDL", "/NJH", "/NJS", "/NC", "/NS")
    if ($ExcludeDirs.Count -gt 0) {
        $args += "/XD"
        $args += $ExcludeDirs
    }
    & robocopy @args | Out-Null
    if ($LASTEXITCODE -ge 8) {
        throw "robocopy 실패 (code=$LASTEXITCODE): $Source -> $Destination"
    }
}

Write-Host "[1/5] 소스 파일 스테이징 중 (data/, .git/, 로그 제외)..."
Copy-SafeTree -Source (Join-Path $Root "src") -Destination (Join-Path $StagePortable "src")
Copy-SafeTree -Source (Join-Path $Root "ui") -Destination (Join-Path $StagePortable "ui")
Copy-SafeTree -Source (Join-Path $Root "scripts") -Destination (Join-Path $StagePortable "scripts") -ExcludeDirs @("cache")
Copy-SafeTree -Source (Join-Path $Root "vendor\hwpxcowork") -Destination (Join-Path $StagePortable "vendor\hwpxcowork") -ExcludeDirs @("logs", "node_modules")

# Remove dev/build-only scripts and the upstream web installer script (unused by the sidebar) from staged package
foreach ($devOnly in @("scripts\build-release.ps1", "scripts\install.ps1", "scripts\smoke-test.mjs", "vendor\hwpxcowork\server\windows-setup.ps1")) {
    $p = Join-Path $StagePortable $devOnly
    if (Test-Path $p) { Remove-Item -Path $p -Force }
}

foreach ($file in @("package.json", "package-lock.json", "start-sidebar.bat", "README.md", "NOTICE.md")) {
    $srcFile = Join-Path $Root $file
    if (Test-Path $srcFile) {
        Copy-Item -Path $srcFile -Destination (Join-Path $StagePortable $file) -Force
    }
}

# Sync version & repository metadata into staged package.json (so auto-updater always knows owner/repo)
$stagedPkgPath = Join-Path $StagePortable "package.json"
$stagedPkg = Get-Content -Path $stagedPkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
$stagedPkg.version = $Version
if ($GithubRepo) {
    $repoSlug = $GithubRepo -replace '^https?://github\.com/', '' -replace '\.git$', ''
    $repoUrl = "https://github.com/$repoSlug"
    if ($stagedPkg.PSObject.Properties.Name -contains "repository") {
        $stagedPkg.repository = @{ type = "git"; url = $repoUrl }
    } else {
        $stagedPkg | Add-Member -MemberType NoteProperty -Name "repository" -Value @{ type = "git"; url = $repoUrl }
    }
}
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($stagedPkgPath, ($stagedPkg | ConvertTo-Json -Depth 10), $utf8NoBom)

Write-Host "[2/5] 운영 의존성(node_modules) 설치 중..."
Push-Location $StagePortable
try {
    $npmCmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $npmCmd) { $npmCmd = Get-Command npm -ErrorAction Stop }
    if (Test-Path (Join-Path $Root "node_modules")) {
        # Prefer clean npm ci when network is available; fall back to copying root node_modules if offline
        & $npmCmd.Source ci --omit=dev --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) {
            Write-Warning "npm ci 실패 — 로컬 node_modules를 대신 복사합니다."
            Copy-SafeTree -Source (Join-Path $Root "node_modules") -Destination (Join-Path $StagePortable "node_modules")
        }
    } else {
        & $npmCmd.Source ci --omit=dev --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) {
            throw "npm ci 실행 실패 (code=$LASTEXITCODE)"
        }
    }
} finally {
    Pop-Location
}

Write-Host "[3/5] 포터블 Node.js v$NodeVersion 런타임 준비 중..."
$RuntimeNodeDir = Join-Path $StagePortable "runtime\node"
New-Item -ItemType Directory -Force -Path $RuntimeNodeDir | Out-Null

if ($UseSystemNodeExe) {
    $sysNode = (Get-Command node.exe -ErrorAction Stop).Source
    Copy-Item -Path $sysNode -Destination (Join-Path $RuntimeNodeDir "node.exe") -Force
    Write-Host "  시스템 node.exe 복사 완료: $sysNode"
} else {
    $nodeZipName = "node-v$NodeVersion-win-x64.zip"
    $nodeZipPath = Join-Path $CacheDir $nodeZipName
    if (-not (Test-Path $nodeZipPath)) {
        $nodeUrl = "https://nodejs.org/dist/v$NodeVersion/$nodeZipName"
        Write-Host "  다운로드 중: $nodeUrl"
        Invoke-WebRequest -Uri $nodeUrl -OutFile $nodeZipPath -UseBasicParsing
    }
    $extractTmp = Join-Path $CacheDir "node-v$NodeVersion-extract"
    if (Test-Path $extractTmp) { Remove-Item -Path $extractTmp -Recurse -Force }
    Expand-Archive -Path $nodeZipPath -DestinationPath $extractTmp -Force
    $extractedNodeExe = Join-Path $extractTmp "node-v$NodeVersion-win-x64\node.exe"
    if (-not (Test-Path $extractedNodeExe)) {
        throw "Node.js ZIP에서 node.exe를 찾지 못했습니다: $extractedNodeExe"
    }
    Copy-Item -Path $extractedNodeExe -Destination (Join-Path $RuntimeNodeDir "node.exe") -Force
    $nodeLicense = Join-Path $extractTmp "node-v$NodeVersion-win-x64\LICENSE"
    if (Test-Path $nodeLicense) {
        Copy-Item -Path $nodeLicense -Destination (Join-Path $RuntimeNodeDir "LICENSE") -Force
    }
    Remove-Item -Path $extractTmp -Recurse -Force
}

# Safety assertion: ensure no user data leaked into stage
if (Test-Path (Join-Path $StagePortable "data")) {
    throw "치명적 오류: 스테이징 폴더에 data/ 디렉터리가 포함되어 있습니다."
}

$artifacts = @()

if (-not $SkipPortableZip) {
    Write-Host "[4/5] 포터블 ZIP 패키지 생성 중..."
    $zipOut = Join-Path $DistDir "HwpAiSidebar-Portable-v$Version.zip"
    if (Test-Path $zipOut) { Remove-Item -Path $zipOut -Force }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::CreateFromDirectory($StagePortable, $zipOut, [System.IO.Compression.CompressionLevel]::Optimal, $false)
    $artifacts += $zipOut
    Write-Host "  생성 완료: $zipOut" -ForegroundColor Green
} else {
    Write-Host "[4/5] 포터블 ZIP 생성 건너뜀 (-SkipPortableZip)"
}

if (-not $SkipInstaller) {
    Write-Host "[5/5] Inno Setup 설치파일(Setup.exe) 빌드 중..."
    Copy-SafeTree -Source $StagePortable -Destination $StageInstaller
    # The installed shortcuts start node.exe directly; the batch file is for the portable ZIP only
    Remove-Item -Path (Join-Path $StageInstaller "start-sidebar.bat") -Force
    [System.IO.File]::WriteAllText((Join-Path $StageInstaller ".installed"), "installed=$Version`n", $utf8NoBom)

    $isccCandidates = @(
        (Get-Command ISCC.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue),
        "C:\Program Files (x86)\Inno Setup 6\ISCC.exe",
        "C:\Program Files\Inno Setup 6\ISCC.exe"
    ) | Where-Object { $_ -and (Test-Path $_) }

    $iscc = $isccCandidates | Select-Object -First 1
    if (-not $iscc) {
        throw "Inno Setup 6 (ISCC.exe)을 찾을 수 없습니다. 설치하거나 -SkipInstaller 옵션을 사용하세요."
    }

    $innoDir = Split-Path -Parent $iscc
    $koreanIsl = Join-Path $innoDir "Languages\Korean.isl"
    $isccArgs = @(
        "/DAppVersion=$Version",
        "/DStageDir=$StageInstaller",
        "/DOutputDir=$DistDir"
    )
    if (Test-Path $koreanIsl) {
        $isccArgs += "/DUseKoreanLang"
    } else {
        Write-Warning "Korean.isl을 찾지 못해 영어 설치 마법사로 빌드합니다."
    }
    $isccArgs += (Join-Path $Root "installer\setup.iss")

    & $iscc @isccArgs
    if ($LASTEXITCODE -ne 0) {
        throw "ISCC 컴파일 실패 (code=$LASTEXITCODE)"
    }
    $setupOut = Join-Path $DistDir "HwpAiSidebar-Setup-v$Version.exe"
    if (-not (Test-Path $setupOut)) {
        throw "설치 파일이 생성되지 않았습니다: $setupOut"
    }
    $artifacts += $setupOut
    Write-Host "  생성 완료: $setupOut" -ForegroundColor Green
} else {
    Write-Host "[5/5] Inno Setup 빌드 건너뜀 (-SkipInstaller)"
}

# Generate SHA256SUMS.txt
if ($artifacts.Count -gt 0) {
    $sumLines = @()
    foreach ($art in $artifacts) {
        $h = (Get-FileHash -Path $art -Algorithm SHA256).Hash.ToLowerInvariant()
        $sumLines += "$h  $(Split-Path -Leaf $art)"
    }
    $sumsPath = Join-Path $DistDir "SHA256SUMS.txt"
    [System.IO.File]::WriteAllText($sumsPath, (($sumLines -join "`n") + "`n"), $utf8NoBom)
    Write-Host "SHA256 체크섬 저장: $sumsPath"
}

Write-Host "`n=== 릴리스 빌드 완료 ===" -ForegroundColor Green
Get-ChildItem -Path $DistDir -File | Select-Object Name, @{Name='SizeMB';Expression={[math]::Round($_.Length/1MB, 2)}}, LastWriteTime | Format-Table -AutoSize
