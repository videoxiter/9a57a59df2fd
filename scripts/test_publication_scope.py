"""Реальный Git: публикация не захватывает посторонние документы и индекс."""
import os
import subprocess
import tempfile
from pathlib import Path
from unittest.mock import patch

from task_progress import publish_files


def main():
    root = Path(os.environ.get("OTP_QA_ROOT", Path.cwd())).resolve()
    with tempfile.TemporaryDirectory(prefix="qa-publication-", dir=root) as temp:
        folder = Path(temp).resolve()
        assert folder.is_relative_to(root)
        repo, remote = folder / "repo", folder / "remote.git"
        repo.mkdir()
        def git(*args):
            return subprocess.check_output(["git", "-C", str(repo), *args], stderr=subprocess.STDOUT).decode().strip()
        environment = {"GIT_AUTHOR_NAME": "QA", "GIT_COMMITTER_NAME": "QA", "GIT_AUTHOR_EMAIL": "qa@example.invalid", "GIT_COMMITTER_EMAIL": "qa@example.invalid"}
        with patch.dict(os.environ, environment):
            subprocess.run(["git", "init", "--bare", "--quiet", str(remote)], check=True)
            git("init", "--quiet")
            (repo / "site").mkdir()
            (repo / "site" / "index.html").write_text("old", encoding="utf-8")
            (repo / "operator.txt").write_text("original", encoding="utf-8")
            (repo / "old-document.txt").write_text("original", encoding="utf-8")
            git("add", ".")
            git("commit", "-m", "fixture")
            git("branch", "-M", "main")
            git("remote", "add", "origin", str(remote))
            (repo / "operator.txt").write_text("operator edit", encoding="utf-8")
            git("add", "operator.txt")
            (repo / "old-document.txt").unlink()
            (repo / "new-document.txt").write_text("untracked", encoding="utf-8")
            (repo / "site" / "index.html").write_text("published", encoding="utf-8")
            assert publish_files(str(repo), ["site"], "publish fixture")
            assert git("show", "HEAD:operator.txt") == "original"
            assert git("show", "HEAD:old-document.txt") == "original"
            assert git("show", "HEAD:site/index.html") == "published"
            assert git("diff", "--cached", "--name-only") == "operator.txt"
            assert (repo / "new-document.txt").exists()
            head = git("rev-parse", "HEAD")
            assert not publish_files(str(repo), ["site"], "no changes")
            assert git("rev-parse", "HEAD") == head
    print("Git: опубликован только результат задания, сторонние документы и индекс сохранены.")


if __name__ == "__main__":
    main()
