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
; 0.1.5 까지 있던 콘솔 실행용 파일과 바로가기
Type: files; Name: "{app}\start-sidebar.bat"
Type: files; Name: "{group}\한글 AI 검토 사이드바 (콘솔 실행).lnk"

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
; 서명된 node.exe 를 직접 연다(중간 스크립트 없음). 최소화한 창은 본체를 띄우고 바로 닫힌다
Name: "{group}\한글 AI 검토 사이드바"; Filename: "{app}\runtime\node\node.exe"; Parameters: "src\launcher.mjs --background"; WorkingDir: "{app}"; IconFilename: "{app}\ui\app-icon.ico"; Flags: runminimized
Name: "{group}\한글 AI 검토 사이드바 제거"; Filename: "{uninstallexe}"
Name: "{autodesktop}\한글 AI 검토 사이드바"; Filename: "{app}\runtime\node\node.exe"; Parameters: "src\launcher.mjs --background"; WorkingDir: "{app}"; IconFilename: "{app}\ui\app-icon.ico"; Flags: runminimized; Tasks: desktopicon

[Run]
; Interactive installation launch checkbox
Filename: "{app}\runtime\node\node.exe"; Parameters: "src\launcher.mjs --background"; WorkingDir: "{app}"; Description: "한글 AI 검토 사이드바 지금 실행"; Flags: nowait postinstall skipifsilent runminimized
; Silent auto-update relaunch when /RELAUNCH flag is supplied by the in-app updater
Filename: "{app}\runtime\node\node.exe"; Parameters: "src\launcher.mjs --background"; WorkingDir: "{app}"; Flags: nowait runminimized; Check: HasRelaunchParam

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

function SidebarRequest(const Method, Path: string): Boolean;
var
  Http: Variant;
begin
  Result := False;
  try
    Http := CreateOleObject('WinHttp.WinHttpRequest.5.1');
    Http.SetTimeouts(1000, 1000, 2000, 2000);
    Http.Open(Method, 'http://127.0.0.1:18787/api/sidebar/' + Path, False);
    Http.Send('');
    Result := Http.Status = 200;
  except
  end;
end;

{ 켜져 있는 사이드바에 종료를 요청하고 끝날 때까지 기다린다.
  응답이 없어 남은 프로그램은 설치 관리자(CloseApplications)가 사용 중인 파일을 확인해 닫는다. }
procedure StopRunningSidebar;
var
  I: Integer;
begin
  if not SidebarRequest('POST', 'shutdown') then Exit;
  for I := 1 to 20 do
  begin
    Sleep(500);
    if not SidebarRequest('GET', 'health') then Break;
  end;
  Sleep(1500);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  StopRunningSidebar;
end;
