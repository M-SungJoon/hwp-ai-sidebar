param(
  [string]$InitialDir = ''
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Web.Extensions

$json = New-Object System.Web.Script.Serialization.JavaScriptSerializer

$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedToolWindow
$owner.Opacity = 0
$owner.Size = New-Object System.Drawing.Size(1, 1)

$placeholder = ([char]0xD3F4) + ([char]0xB354) + ' ' + ([char]0xC120) + ([char]0xD0DD)
$title = ([char]0xCC38) + ([char]0xACE0) + ' ' + ([char]0xC790) + ([char]0xB8CC) + ' ' + ([char]0xD3F4) + ([char]0xB354) + ' ' + ([char]0xB610) + ([char]0xB294) + ' ' + ([char]0xD30C) + ([char]0xC77C) + ' ' + ([char]0xC120) + ([char]0xD0DD)

$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = $title
$dlg.ValidateNames = $false
$dlg.CheckFileExists = $false
$dlg.CheckPathExists = $true
$dlg.FileName = $placeholder

if ($InitialDir -and (Test-Path -LiteralPath $InitialDir -PathType Container)) {
  $dlg.InitialDirectory = $InitialDir
}

try {
  $owner.Show()
  $owner.Activate()
  $res = $dlg.ShowDialog($owner)
  if ($res -ne [System.Windows.Forms.DialogResult]::OK -or [string]::IsNullOrWhiteSpace($dlg.FileName)) {
    [Console]::Out.WriteLine($json.Serialize(@{ ok = $true; cancelled = $true; path = ''; isDirectory = $false }))
    exit 0
  }

  $chosen = $dlg.FileName
  if (Test-Path -LiteralPath $chosen -PathType Leaf) {
    [Console]::Out.WriteLine($json.Serialize(@{ ok = $true; cancelled = $false; path = $chosen; isDirectory = $false }))
    exit 0
  }

  $dirPath = [System.IO.Path]::GetDirectoryName($chosen)
  if (-not $dirPath -or -not (Test-Path -LiteralPath $dirPath -PathType Container)) {
    [Console]::Out.WriteLine($json.Serialize(@{ ok = $false; error = 'Selected folder path is invalid.' }))
    exit 1
  }

  [Console]::Out.WriteLine($json.Serialize(@{ ok = $true; cancelled = $false; path = $dirPath; isDirectory = $true }))
  exit 0
}
finally {
  try { $dlg.Dispose() } catch {}
  try { $owner.Close(); $owner.Dispose() } catch {}
}
