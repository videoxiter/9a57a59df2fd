"""Изолированная проверка установки. Нужна сборка /DTestUpgrade и разрешение на C:\\Scripts."""
import json
import os
from pathlib import Path
import shutil
import sys
import winreg

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app/tray"))
import otp_upgrade as upgrade

base = Path(os.environ["OTP_UPGRADE_FIXTURE"])
if (base.drive.upper() != "G:" or not base.name.startswith("upgrade-test-")
        or not upgrade.safe_path(base) or Path(os.environ["APPDATA"]) != base):
    raise RuntimeError("Укажите отдельный каталог теста на G:")
test = upgrade.Startup(qa=True)
old = base / "Programs" / "OtpTray"
config = base / "OtpTray" / "config.json"
marker = b"otp upgrade unrelated"
sentinel = old / "not-otp.txt"
foreign = base / "Other" / "OtpTray.exe"
command = test.folder / "ОТП.cmd"
shortcut = test.folder / "Старая ОТП.lnk"
keep = test.folder / "Чужая программа.cmd"
target = upgrade.TARGET


def profile(slug):
    return json.dumps(dict(slug=slug, token="fixture-only", device="qa", hotkeysOff=True,
                           pending_event={"id": "test-not-sent"}, autostart=False)).encode()


def set_values(key, values):
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key) as handle:
        for name, value in values.items():
            winreg.SetValueEx(handle, name, 0, winreg.REG_SZ, str(value))


def prepare():
    from win32com.shell import shell
    import pythoncom
    assert not old.exists() and not target.exists()
    try:
        winreg.OpenKey(winreg.HKEY_CURRENT_USER, upgrade.QA_KEY)
    except FileNotFoundError:
        pass
    else:
        raise RuntimeError("Ключ теста уже существует")
    src = Path(os.environ["OTP_OLD_FIXTURE"])
    assert upgrade.genuine(src / "OtpTray.exe")
    shutil.copytree(src, old)
    sentinel.write_bytes(marker)
    (old / "_internal" / "unrelated.ini").write_bytes(marker)
    foreign.parent.mkdir()
    foreign.write_bytes(marker)
    config.parent.mkdir()
    config.write_bytes(profile("employee"))
    test.folder.mkdir()
    exe = old / "OtpTray.exe"
    command.write_text(f'@echo off\nstart "" "{exe}"\n', encoding="cp1251")
    keep.write_text(f'@echo off\nstart "" "{exe}"\necho keep\n', encoding="cp1251")
    link = pythoncom.CoCreateInstance(shell.CLSID_ShellLink, None, pythoncom.CLSCTX_INPROC_SERVER,
                                      shell.IID_IShellLink)
    link.SetPath(str(exe))
    link.QueryInterface(pythoncom.IID_IPersistFile).Save(str(shortcut), True)
    set_values(test.uninstall, {"InstallLocation": old})
    set_values(test.run, {"OtpTray": f'"{exe}"', "old alias": exe, "foreign": foreign})
    assert len(list(test.entries())) == 5
    assert test.candidates() == {exe}
    (base / "fixture-created").write_bytes(marker)
    print("Тестовая копия, 4 записи ОТП и посторонние файлы подготовлены")


def check(manager=False):
    assert (base / "fixture-created").read_bytes() == marker
    assert config.read_bytes() == profile("admin" if manager else "employee")
    assert upgrade.genuine(target)
    assert not (old / "OtpTray.exe").exists()
    assert sentinel.read_bytes() == (old / "_internal" / "unrelated.ini").read_bytes() == marker
    assert foreign.read_bytes() == marker and keep.is_file()
    assert not command.exists() and not shortcut.exists()
    expected = {"foreign": foreign}
    if not manager:
        expected["OtpTray"] = target
    assert dict(test.entries()) == expected
    print("Настройки и посторонние файлы совпали, старого EXE нет. Записей ОТП:", len(expected)-1)


def cleanup():
    assert (base / "fixture-created").read_bytes() == marker
    for sub in (test.uninstall, test.run, upgrade.QA_KEY):
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, sub)


if __name__ == "__main__":
    action = sys.argv[1]
    if action == "prepare":
        prepare()
    elif action == "manager":
        check()
        config.write_bytes(profile("admin"))
    elif action == "cleanup":
        cleanup()
    else:
        assert action in ("employee","admin")
        check(action == "admin")
