; Инсталлятор приложения «ОТП» (Windows).
; Собирается Inno Setup 6: ISCC.exe OTP-Tray-Setup.iss
; Ставит приложение в C:\Scripts, создаёт ярлыки и автозапуск.

#define AppName "ОТП — учёт рабочего времени"
#define AppShort "OTP Tray"
#define AppVersion "3.7.1"
#define AppInstallDir "C:\Scripts"
#define AppPublisher "Яковлев Евгений Евгеньевич"
#define AppExe "OtpTray.exe"

[Setup]
AppId={{8E2B6C11-7A4D-4F5E-9B33-0B9C1E7A2D51}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppPublisher}
DefaultDirName={code:DefaultInstallDir}
DefaultGroupName=ОТП
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
DisableDirPage=yes
DirExistsWarning=no
UsePreviousAppDir=no
; приложение трей-ное, у него нет окна, поэтому стандартное «закройте приложение»
; работать не может — закрываем процесс сами в PrepareToInstall
CloseApplications=no
OutputDir=..\..\..\dist
OutputBaseFilename=OTP-Tray-Setup-{#AppVersion}
SetupIconFile=..\..\assets\app.ico
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\{#AppExe}
UninstallDisplayName={#AppName}
Uninstallable=not IsPilotMode
CreateUninstallRegKey=not IsPilotMode
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"

[Tasks]
Name: "desktopicon"; Description: "Создать значок на рабочем столе"; GroupDescription: "Дополнительно:"

#if !FileExists(SourcePath + "\..\dist\OtpTray\Portal\OtpPortal.exe")
#error "Run python scripts/build_tray_portal.py"
#endif
[Files]
; сборка папочная (--onedir): приложение не распаковывает себя в %TEMP%,
; поэтому антивирус не может «съесть» python313.dll
Source: "..\dist\OtpTray\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\README-СОТРУДНИК.md"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\ОТП"; Filename: "{app}\{#AppExe}"; Check: not IsPilotMode
Name: "{group}\Инструкция (Markdown)"; Filename: "{app}\README-СОТРУДНИК.md"; Check: not IsPilotMode
Name: "{userstartup}\ОТП"; Filename: "{app}\{#AppExe}"; Check: ShouldAutostart
Name: "{userdesktop}\ОТП"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon; Check: not IsPilotMode

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; \
    ValueName: "OtpTray"; ValueData: """{app}\{#AppExe}"""; Flags: uninsdeletevalue; Check: ShouldAutostart

[Run]
; запуск через cmd start: процесс отвязывается от установщика и не гаснет
; после его завершения (прямой запуск иногда не переживал выход установщика)
Filename: "{cmd}"; Parameters: "/c start """" ""{app}\{#AppExe}"""; WorkingDir: "{app}"; Flags: nowait; Check: not IsPilotMode

[Code]
var
  ResultCode: Integer;

function PilotRequested: Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
    if CompareText(ParamStr(I), '/PILOT=1') = 0 then
    begin
      Result := True;
      Exit;
    end;
end;

function IsPilotMode: Boolean;
begin
#ifdef EnablePilotMode
  Result := PilotRequested;
#else
  Result := False;
#endif
end;

function InitializeSetup: Boolean;
begin
  Result := not PilotRequested or IsPilotMode;
  if not Result then
  begin
    Log('Пилотный режим доступен только в тестовом установщике.');
    SuppressibleMsgBox('Пилотный режим доступен только в тестовом установщике.',
                       mbError, MB_OK, IDOK);
  end;
end;

function DefaultInstallDir(Param: String): String;
begin
  if IsPilotMode then
    Result := ExpandConstant('{src}\OtpTray-pilot')
  else
    Result := '{#AppInstallDir}';
end;

procedure InitializeWizard;
begin
  if not IsPilotMode then
    WizardForm.DirEdit.Text := DefaultInstallDir('');
end;

function ShouldAutostart: Boolean;
var
  ProfileText: AnsiString;
  CompactText: String;
begin
  Result := not IsPilotMode;
  if not Result then Exit;
  if LoadStringFromFile(ExpandConstant('{userappdata}\OtpTray\config.json'), ProfileText) then
  begin
    CompactText := String(ProfileText);
    StringChangeEx(CompactText, ' ', '', True);
    StringChangeEx(CompactText, #9, '', True);
    StringChangeEx(CompactText, #13, '', True);
    StringChangeEx(CompactText, #10, '', True);
    Result := Pos('"slug":"admin"', CompactText) = 0;
  end;
end;

{ Перед копированием файлов закрываем запущенное приложение.
  Оно трей-ное: у него нет окна, и стандартное «закройте приложение» не срабатывает
  (пользователь жмёт «ОК», а процесс остаётся). }
function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if IsPilotMode then
  begin
    if CompareText(WizardDirValue, DefaultInstallDir('')) <> 0 then
      Result := 'Пилотная установка использует папку OtpTray-pilot рядом с установщиком.';
    Exit;
  end;
  if CompareText(WizardDirValue, DefaultInstallDir('')) <> 0 then
  begin
    Result := 'Установка ОТП разрешена только в {#AppInstallDir}.';
    Exit;
  end;
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM {#AppExe}', '',
       SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(800);
end;

{ После установки приложение запускает запись [Run] выше — она работает
  и при обычной, и при тихой установке. }
