"""Переезд OTPTray. Не запускаем старые программы и не меняем профиль."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import sys

TARGET = Path(r"C:\Scripts\OtpTray.exe")
RUN = r"Software\Microsoft\Windows\CurrentVersion\Run"
UNINSTALL = (r"Software\Microsoft\Windows\CurrentVersion\Uninstall"
             r"\{8E2B6C11-7A4D-4F5E-9B33-0B9C1E7A2D51}_is1")
QA_KEY = r"Software\OtpTray-Upgrade-Test-391"
EXE = "OtpTray.exe"


def safe_path(path):
    if not path.is_absolute() or path.drive.startswith("\\") or ".." in path.parts:
        return False
    return all(not p.is_symlink() and not p.is_junction() for p in (path, *path.parents))


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def genuine(path):
    """Проверяем точку входа PyInstaller и ресурсы ОТП, не исполняя найденный файл."""
    try:
        if path.name.lower() != EXE.lower() or not safe_path(path) or not path.is_file():
            return False
        with path.open("rb") as f:
            if f.read(2) != b"MZ" or f.seek(0, 2) < 65536:
                return False
            f.seek(-65536, 2)
            tail = f.read()
        if b"sotp_tray\0" not in tail or b"MEI\014\013\012\013\016" not in tail:
            return False
        icons = path.parent / "_internal" / "icons"
        return safe_path(icons) and all((icons / n).is_file() for n in
                                        ("tray-work-32.png", "tray-lunch-16.png", "app.ico"))
    except OSError:
        return False


def direct(value):
    v = os.path.expandvars(value.strip())
    if v.startswith('"') and v.endswith('"'):
        v = v[1:-1]
    if '"' in v or not v.lower().endswith("\\otptray.exe"):
        return None
    path = Path(v)
    return path if safe_path(path) else None


def shortcut(path):
    import win32timezone  # GetPath преобразует даты WIN32_FIND_DATA в собранном EXE.
    import pythoncom
    from win32com.shell import shell
    pythoncom.CoInitialize()
    try:
        link = pythoncom.CoCreateInstance(shell.CLSID_ShellLink, None,
                                          pythoncom.CLSCTX_INPROC_SERVER, shell.IID_IShellLink)
        link.QueryInterface(pythoncom.IID_IPersistFile).Load(str(path))
        return direct(link.GetPath(4)[0]) if not link.GetArguments() else None
    except pythoncom.com_error:
        return None  # Повреждённый или неподдерживаемый ярлык.
    finally:
        pythoncom.CoUninitialize()


def startup_target(file):
    if not safe_path(file):
        return None
    if file.suffix.lower() == ".lnk":
        return shortcut(file)
    if file.suffix.lower() not in (".cmd", ".bat") or file.stat().st_size > 4096:
        return None
    raw = file.read_bytes()
    for enc in ("utf-8-sig", "cp1251"):
        try:
            lines = [line.strip() for line in raw.decode(enc).splitlines() if line.strip()]
        except UnicodeError:
            continue
        if lines and lines[0].lower() == "@echo off":
            lines.pop(0)
        if len(lines) == 1:
            match = re.fullmatch(r'(?i)start\s+""\s+("[^"]+")', lines[0])
            if match:
                dest = direct(match[1])
                if dest and (dest == TARGET or genuine(dest)):
                    return dest
    return None


class Startup:
    def __init__(self, qa=False):
        import winreg
        self.reg = winreg
        self.qa = qa
        self.run = QA_KEY + r"\Run" if qa else RUN
        self.uninstall = QA_KEY + r"\Uninstall" if qa else UNINSTALL
        if qa:
            self.folder = Path(os.environ["APPDATA"]) / "Startup"
        else:
            from win32com.shell import shell, shellcon
            self.folder = Path(shell.SHGetFolderPath(0, shellcon.CSIDL_STARTUP, 0, 0))

    def previous(self):
        try:
            with self.reg.OpenKey(self.reg.HKEY_CURRENT_USER, self.uninstall) as key:
                folder = self.reg.QueryValueEx(key, "InstallLocation")[0]
            if folder:
                yield Path(folder) / EXE
        except FileNotFoundError:
            pass
        yield Path(os.environ["LOCALAPPDATA"]) / "Programs" / "OtpTray" / EXE

    def entries(self):
        r = self.reg
        try:
            with r.OpenKey(r.HKEY_CURRENT_USER, self.run) as key:
                for i in range(r.QueryInfoKey(key)[1]):
                    name, value, kind = r.EnumValue(key, i)
                    if kind in (r.REG_SZ, r.REG_EXPAND_SZ):
                        dest = direct(value)
                        if dest:
                            yield name, dest
        except FileNotFoundError:
            pass
        for path in self.folder.glob("*"):
            try:
                dest = startup_target(path)
            except OSError:
                continue  # Неизвестный или повреждённый ярлык не меняем.
            if dest:
                yield path, dest

    def candidates(self):
        return {p for p in [*self.previous(), *(v for _, v in self.entries())]
                if p != TARGET and genuine(p)}

    def configure(self, enabled, old=()):
        """Сначала устанавливаем и проверяем основной запуск, затем снимаем дубли."""
        r = self.reg
        with r.CreateKeyEx(r.HKEY_CURRENT_USER, self.run, 0, r.KEY_READ | r.KEY_SET_VALUE) as key:
            try:
                existing = r.QueryValueEx(key, "OtpTray")[0]
            except FileNotFoundError:
                existing = None
            if existing is not None and (not isinstance(existing, str) or
                                         direct(existing) not in {TARGET, *old}):
                raise ValueError("Запись OtpTray занята другой командой")
            if enabled:
                r.SetValueEx(key, "OtpTray", 0, r.REG_SZ, f'"{TARGET}"')
                if direct(r.QueryValueEx(key, "OtpTray")[0]) != TARGET:
                    raise OSError("Не удалось проверить автозапуск")
            for item, dest in list(self.entries()):
                if dest != TARGET and dest not in old:
                    continue
                if isinstance(item, Path):
                    if startup_target(item) == dest:
                        item.unlink()
                elif not enabled or item.lower() != "otptray":
                    if direct(r.QueryValueEx(key, item)[0]) == dest:
                        r.DeleteValue(key, item)
        left = [p for _, p in self.entries() if p == TARGET or p in old]
        if left != ([TARGET] if enabled else []):
            raise OSError("Не удалось проверить отсутствие дублей")


def stop_known(paths):
    import psutil
    own = psutil.Process()
    for proc in psutil.process_iter(["name"]):
        if proc.pid == own.pid or (proc.info["name"] or "").lower() not in ("otptray.exe","otpportal.exe"):
            continue
        try:
            path = Path(proc.exe())
            if path not in paths or proc.username() != own.username():
                continue
            proc.terminate()
            proc.wait(10)
        except psutil.NoSuchProcess:
            continue


def retire(path, fingerprint, bundle):
    if path == TARGET or not genuine(path) or digest(path) != fingerprint:
        return
    if path.samefile(TARGET):
        return
    path.unlink()
    # В выделенной папке удаляем только совпадающие с дистрибутивом файлы.
    if path.parent.name.lower() != "otptray":
        return
    dirs = set()
    for src in bundle.rglob("*"):
        if not src.is_file() or not safe_path(src):
            continue
        dest = path.parent / src.relative_to(bundle)
        if safe_path(dest) and dest.is_file() and digest(src) == digest(dest):
            dest.unlink()
            dirs.update(p for p in dest.parents if p.is_relative_to(path.parent))
    for folder in sorted(dirs, key=lambda p: len(p.parts), reverse=True):
        if safe_path(folder) and folder.is_dir() and not any(folder.iterdir()):
            folder.rmdir()


def install(stage, qa=False):
    bundle = Path(sys.executable).parent
    if bundle.name != "{app}" or not genuine(bundle / EXE):
        raise ValueError("Не найден проверенный комплект установки")
    state = bundle.parent / "otp-upgrade.json"
    startup = Startup(qa)
    if not safe_path(TARGET):
        raise ValueError("Путь установки содержит ссылку")
    if any(not safe_path(TARGET.parent / p.relative_to(bundle)) for p in bundle.rglob("*")):
        raise ValueError("В папке установки обнаружена ссылка")
    if stage == "prepare":
        if TARGET.exists() and not genuine(TARGET):
            raise ValueError("Путь назначения занят посторонним файлом")
        if not TARGET.exists():
            for item in bundle.iterdir():
                if (TARGET.parent / item.name).exists():
                    raise ValueError("Путь назначения занят посторонними файлами")
        old = startup.candidates()
        state.write_text(json.dumps({str(p): digest(p) for p in old}), encoding="utf-8")
        paths = {p for p in old | {TARGET} if genuine(p)}
        stop_known(paths | {p.parent / "Portal" / "OtpPortal.exe" for p in paths})
        return
    if stage != "finish" or not genuine(TARGET):
        raise ValueError("Не удалось проверить новую установку")
    for src in bundle.rglob("*"):
        if src.is_file():
            dst = TARGET.parent / src.relative_to(bundle)
            if not safe_path(dst) or digest(dst) != digest(src):
                raise ValueError("Установленные файлы отличаются от сборки")
    old = {Path(p): h for p,h in json.loads(state.read_text("utf-8")).items() if genuine(Path(p))}
    cfg = Path(os.environ["APPDATA"]) / "OtpTray" / "config.json"
    profile = json.loads(cfg.read_text("utf-8-sig")) if cfg.exists() else {}
    startup.configure(profile.get("slug") != "admin", old)
    for path, fingerprint in old.items():
        retire(path, fingerprint, bundle)
