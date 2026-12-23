; Inno Setup 6 Script for HWP AI Sidebar (한글 AI 검토 사이드바)
; Built via scripts/build-release.ps1 or GitHub Actions (.github/workflows/release.yml)

#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif
#ifndef StageDir
  #define StageDir "..\dist\stage-installer"
#endif
#ifndef OutputDir
  #define OutputDir "..\dist"
#endif

[Setup]
AppId={{8D6E4A21-7C3F-4B9E-A512-3F8E9D1C2B40}
AppName=한글 AI 검토 사이드바
AppVerName=한글 AI 검토 사이드바 v{#AppVersion}
AppVersion={#AppVersion}
AppPublisher=hwp-ai-sidebar
DefaultDirName={localappdata}\HwpAiSidebar\app
DefaultGroupName=한글 AI 검토 사이드바
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir={#OutputDir}
OutputBaseFilename=HwpAiSidebar-Setup-v{#AppVersion}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes
RestartApplications=no
SetupIconFile=..\ui\app-icon.ico
UninstallDisplayIcon={app}\ui\app-icon.ico
UninstallDisplayName=한글 AI 검토 사이드바
ChangesEnvironment=no

[Languages]
#ifdef UseKoreanLang
Name: "korean"; MessagesFile: "compiler:Languages\Korean.isl"
#endif
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "바탕 화면에 바로 가기 만들기"; GroupDescription: "추가 작업:"

[InstallDelete]
; Clean stale app files on upgrade while preserving {localappdata}\HwpAiSidebar\data
Type: filesandordirs; Name: "{app}\src"
Type: filesandordirs; Name: "{app}\ui"
Type: filesandordirs; Name: "{app}\scripts"
Type: filesandordirs; Name: "{app}\vendor"
Type: filesandordirs; Name: "{app}\node_modules"
Type: filesandordirs; Name: "{app}\runtime"

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\한글 AI 검토 사이드바"; Filename: "{sys}\wscript.exe"; Parameters: "//nologo ""{app}\scripts\launch-sidebar.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\ui\app-icon.ico"
Name: "{group}\한글 AI 검토 사이드바 (콘솔 실행)"; Filename: "{app}\start-sidebar.bat"; WorkingDir: "{app}"; IconFilename: "{app}\ui\app-icon.ico"
Name: "{group}\한글 AI 검토 사이드바 제거"; Filename: "{uninstallexe}"
Name: "{autodesktop}\한글 AI 검토 사이드바"; Filename: "{sys}\wscript.exe"; Parameters: "//nologo ""{app}\scripts\launch-sidebar.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\ui\app-icon.ico"; Tasks: desktopicon

[Run]
; Interactive installation launch checkbox
Filename: "{sys}\wscript.exe"; Parameters: "//nologo ""{app}\scripts\launch-sidebar.vbs"""; WorkingDir: "{app}"; Description: "한글 AI 검토 사이드바 지금 실행"; Flags: nowait postinstall skipifsilent
; Silent auto-update relaunch when /RELAUNCH flag is supplied by the in-app updater
Filename: "{sys}\wscript.exe"; Parameters: "//nologo ""{app}\scripts\launch-sidebar.vbs"""; WorkingDir: "{app}"; Flags: nowait runhidden; Check: HasRelaunchParam

[Code]
function HasRelaunchParam: Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
  begin
    if CompareText(ParamStr(I), '/RELAUNCH') = 0 then
    begin
      Result := True;
      Exit;
    end;
  end;
end;

procedure StopRunningSidebar(const AppDir: string);
var
  ResultCode: Integer;
  EscapedDir: string;
  PsCmd: string;
begin
  EscapedDir := AppDir;
  StringChangeEx(EscapedDir, '''', '''''', True);
  PsCmd :=
    '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "' +
    'try { Invoke-RestMethod -Method Post -Uri ''http://127.0.0.1:18787/api/sidebar/shutdown'' -TimeoutSec 2 | Out-Null; Start-Sleep -Milliseconds 1200 } catch {}; ' +
    '$target = ''' + EscapedDir + '''; ' +
    'if ($target) { ' +
      'Get-CimInstance Win32_Process | Where-Object { ' +
        '($_.Name -eq ''node.exe'' -or $_.Name -eq ''powershell.exe'') -and ' +
        '$_.CommandLine -and $_.CommandLine.IndexOf($target, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 ' +
      '} | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {} } ' +
    '}"';
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), PsCmd, '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(400);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  StopRunningSidebar(ExpandConstant('{app}'));
end;
