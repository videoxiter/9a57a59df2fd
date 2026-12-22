"""Окно сайта OTPTray. Канал дочернего процесса закрывается вместе с приложением."""
import re
import subprocess
import sys
import threading
import uuid
from pathlib import Path


class Portal:
    def __init__(self, base, current, on_error):
        self.base = base
        self.current = current
        self.on_error = on_error
        self.lock = threading.Lock()
        self.process = None
        self.account = None

    def _watch(self, child, account):
        while child.poll() is None:
            if self.current() != account:
                with self.lock:
                    if self.process is child:
                        self._disconnect()
                return
            try:
                child.wait(timeout=1)
            except subprocess.TimeoutExpired:
                continue
        with self.lock:
            if self.process is not child:
                return
            self._disconnect()
        if child.returncode:
            self.on_error()

    def _disconnect(self):
        child, self.process = self.process, None
        self.account = None
        if child and child.stdin:
            try:
                child.stdin.close()
            except OSError:
                pass

    def open(self, url):
        slug, token = self.current()
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", slug or "") or not token:
            return False
        if not url.startswith(self.base) or any(char in url for char in "\r\n\\"):
            return False
        try:
            token_id = uuid.UUID(token)
        except (ValueError, TypeError, AttributeError):
            return False
        binary = Path(sys.executable).parent / "Portal" / "OtpPortal.exe"
        with self.lock:
            if self.process is not None and (self.account != (slug, token) or self.process.poll() is not None):
                self._disconnect()
            try:
                line = url + "\n"
                if not self.process:
                    self.process = subprocess.Popen(
                        [str(binary)], cwd=str(binary.parent), stdin=subprocess.PIPE,
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                        creationflags=subprocess.CREATE_NO_WINDOW,
                    )
                    self.account = (slug, token)
                    line = f"{slug}\n{token_id}\n" + line
                    threading.Thread(target=self._watch, args=(self.process, self.account), daemon=True).start()
                self.process.stdin.write(line.encode("utf-8"))
                self.process.stdin.flush()
                return True
            except OSError:
                self._disconnect()
                return False
