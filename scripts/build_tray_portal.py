"""Сборка окна ОТП на Windows. Требуется готовая папка PyInstaller OtpTray."""
import argparse
import hashlib
from pathlib import Path
import os
import subprocess
import urllib.request
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
SDK = "1.0.4402.50"
SHA = "ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b"


def build(qa=False):
    cache = Path("G:/LMStudio/Codex/otp-release-3.7.0-2212")
    cache.mkdir(parents=True, exist_ok=True)
    package = cache / "webview.nupkg"
    if not package.exists():
        urllib.request.urlretrieve(
            f"https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/{SDK}/microsoft.web.webview2.{SDK}.nupkg", package)
    if hashlib.sha256(package.read_bytes()).hexdigest() != SHA:
        raise ValueError("Неверная контрольная сумма SDK WebView2")
    target = cache / "qa" if qa else ROOT / "app/tray/dist/OtpTray/Portal"
    target.mkdir(parents=True, exist_ok=True)
    with ZipFile(package) as archive:
        for src in ("lib/net462/Microsoft.Web.WebView2.Core.dll",
                    "lib/net462/Microsoft.Web.WebView2.WinForms.dll",
                    "runtimes/win-x64/native/WebView2Loader.dll"):
            (target / Path(src).name).write_bytes(archive.read(src))
        for name in archive.namelist():
            if Path(name).name.lower() in ("license.txt", "license.md", "thirdpartynotices.txt"):
                (target / Path(name).name).write_bytes(archive.read(name))
    cmd = [str(Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"),
           "/nologo", "/codepage:65001", "/target:winexe", "/platform:x64",
           "/out:OtpPortal.exe", "/r:Microsoft.Web.WebView2.Core.dll",
           "/r:Microsoft.Web.WebView2.WinForms.dll", "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll",
           "/win32icon:" + str(ROOT / "app/assets/app.ico")]
    if qa:
        cmd.append("/define:QA")
    subprocess.run([*cmd, str(ROOT / "app/tray/OtpPortal.cs")], cwd=target, check=True,
                   env={**os.environ, "TEMP": str(cache), "TMP": str(cache)})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--qa", action="store_true")
    build(parser.parse_args().qa)
