param(
  [string]$InitialDir = '',
  [switch]$FolderOnly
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

if ($FolderOnly) {
  # FolderBrowserDialog is the old tree view on .NET Framework, so open the Explorer-style folder picker directly.
  # Keep this file ASCII: it has no BOM and Windows PowerShell would misread other characters.
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class FolderPicker {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class FileOpenDialog {}
  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
    [PreserveSig] int Show(IntPtr owner);
    void SetFileTypes(uint n, IntPtr types); void SetFileTypeIndex(uint i); void GetFileTypeIndex(out uint i);
    void Advise(IntPtr events, out uint cookie); void Unadvise(uint cookie);
    void SetOptions(uint options); void GetOptions(out uint options);
    void SetDefaultFolder(IShellItem item); void SetFolder(IShellItem item);
    void GetFolder(out IShellItem item); void GetCurrentSelection(out IShellItem item);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name); void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text); void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
    void GetResult(out IShellItem item);
  }
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(IntPtr bc, ref Guid bhid, ref Guid riid, out IntPtr ppv); void GetParent(out IShellItem item);
    void GetDisplayName(uint form, [MarshalAs(UnmanagedType.LPWStr)] out string name);
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr bc, ref Guid riid, out IShellItem item);
  public static string Pick(IntPtr owner, string title, string initial) {
    var dlg = (IFileDialog)new FileOpenDialog();
    try {
      uint options; dlg.GetOptions(out options);
      dlg.SetOptions(options | 0x20u | 0x40u | 0x800u); // PICKFOLDERS | FORCEFILESYSTEM | PATHMUSTEXIST
      dlg.SetTitle(title);
      if (!string.IsNullOrEmpty(initial)) {
        Guid iid = typeof(IShellItem).GUID; IShellItem start;
        SHCreateItemFromParsingName(initial, IntPtr.Zero, ref iid, out start);
        dlg.SetFolder(start);
      }
      int hr = dlg.Show(owner);
      if (hr == unchecked((int)0x800704C7)) return ""; // cancelled
      Marshal.ThrowExceptionForHR(hr);
      IShellItem picked; dlg.GetResult(out picked);
      string path; picked.GetDisplayName(0x80058000u, out path);
      return path;
    } finally { Marshal.ReleaseComObject(dlg); }
  }
}
'@
  $folderTitle = ([char]0xB300) + ([char]0xC870) + ([char]0xD560) + ' ' + ([char]0xD30C) + ([char]0xC77C) + ([char]0xC774) + ' ' + ([char]0xB4E0) + ' ' + $placeholder
  $start = ''
  if ($InitialDir -and (Test-Path -LiteralPath $InitialDir -PathType Container)) { $start = $InitialDir }
  try {
    $owner.Show()
    $owner.Activate()
    $picked = [FolderPicker]::Pick($owner.Handle, $folderTitle, $start)
    [Console]::Out.WriteLine($json.Serialize(@{ ok = $true; cancelled = ($picked -eq ''); path = $picked; isDirectory = ($picked -ne '') }))
    exit 0
  }
  finally {
    try { $owner.Close(); $owner.Dispose() } catch {}
  }
}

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
