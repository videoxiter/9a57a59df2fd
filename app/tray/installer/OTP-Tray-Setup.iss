; Инсталлятор приложения «ОТП» (Windows).
; Собирается Inno Setup 6: ISCC.exe OTP-Tray-Setup.iss
; Ставит приложение в C:\Scripts, создаёт ярлыки и автозапуск.

#define AppName "ОТП — учёт рабочего времени"
#define AppShort "OTP Tray"
#define AppVersion "4.2.0"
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
Uninstallable=not IsIsolated
CreateUninstallRegKey=not IsIsolated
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
Name: "{group}\ОТП"; Filename: "{app}\{#AppExe}"; Check: not IsIsolated
Name: "{group}\Инструкция (Markdown)"; Filename: "{app}\README-СОТРУДНИК.md"; Check: not IsIsolated
Name: "{userdesktop}\ОТП"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon; Check: not IsIsolated

[Run]
; запуск через cmd start: процесс отвязывается от установщика и не гаснет
; после его завершения (прямой запуск иногда не переживал выход установщика)
Filename: "{cmd}"; Parameters: "/c start """" ""{app}\{#AppExe}"""; WorkingDir: "{app}"; Flags: nowait; Check: CanStart

[Code]
var
  UpgradeOK: Boolean;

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

function IsIsolated: Boolean;
begin
#ifdef TestUpgrade
  Result := True;
#else
  Result := IsPilotMode;
#endif
end;

function CanStart: Boolean;
begin
  Result := UpgradeOK and (not IsIsolated);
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

function Upgrade(const Stage: String): String;
var
  Code: Integer;
  Folder: String;
  Args: String;
  ErrorText: AnsiString;
begin
  Folder := ExpandConstant('{tmp}\') + '{app}';
#ifdef TestUpgrade
  Args := '--upgrade-qa ';
#else
  Args := '--upgrade ';
#endif
  Result := 'Не удалось проверить установку ОТП (' + Stage + ').';
  if Exec(Folder + '\{#AppExe}', Args + Stage, Folder, SW_HIDE, ewWaitUntilTerminated, Code) then
    if Code = 0 then Result := '';
  if (Result <> '') and LoadStringFromFile(ExpandConstant('{tmp}\otp-upgrade-error.txt'), ErrorText) then
    Result := Result + ' ' + UTF8Decode(ErrorText);
  Log('OTP ' + Stage + ': ' + Result);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if CompareText(WizardDirValue, DefaultInstallDir('')) <> 0 then
  begin
    Result := 'Установка ОТП разрешена только в ' + DefaultInstallDir('') + '.';
    Exit;
  end;
  if IsPilotMode then Exit;
  ExtractTemporaryFiles('{app}\*');
  Result := Upgrade('prepare');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Problem: String;
begin
  if (CurStep = ssPostInstall) and (not IsPilotMode) then
  begin
    Problem := Upgrade('finish');
    UpgradeOK := Problem = '';
    if not UpgradeOK then
      RaiseException(Problem);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Command: String;
begin
  if CurUninstallStep = usPostUninstall then
    if RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'OtpTray', Command) then
      if CompareText(Command, '"' + ExpandConstant('{app}\{#AppExe}') + '"') = 0 then
        RegDeleteValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'OtpTray');
end;
