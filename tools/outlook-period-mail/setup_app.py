"""One-time Windows installer for the self-contained Outlook helper."""
from pathlib import Path
import subprocess
import sys
import threading
import tkinter as tk
from tkinter import ttk

ROOT = Path(__file__).resolve().parent


def install():
    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
         str(ROOT / "install-exe.ps1"), "-Source", str(ROOT)],
        capture_output=True, timeout=60,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if result.returncode:
        raise RuntimeError("도우미를 실행하지 못했습니다. 회사 PC의 보안 설정과 포트 47831 사용 여부를 확인해 주세요.")


def main():
    if "--self-test" in sys.argv:
        return 0 if all((ROOT / name).is_file() for name in ("DispatchMailHelper.exe", "install-exe.ps1")) else 1

    root = tk.Tk()
    root.title("배차 메일 도우미 설치")
    root.geometry("510x310")
    root.resizable(False, False)
    root.configure(padx=24, pady=20)
    ttk.Label(root, text="배차 메일 도우미 설치", font=("맑은 고딕", 16, "bold")).pack(anchor="w")
    ttk.Label(root, text="한 번 설치하면 배차 웹에서 Outlook 초안을 바로 열 수 있습니다.\n클래식 Outlook이 설치되어 있어야 합니다.",
              font=("맑은 고딕", 10), justify="left").pack(anchor="w", pady=(14, 18))
    status = tk.StringVar(value="설치 시작을 눌러 주세요.")
    label = ttk.Label(root, textvariable=status, font=("맑은 고딕", 10), justify="left", wraplength=460)
    label.pack(anchor="w", fill="x")
    buttons = ttk.Frame(root)
    buttons.pack(side="bottom", anchor="e")

    def done(error):
        close.configure(state="normal")
        if error:
            status.set("설치하지 못했습니다.\n" + error)
            start.configure(state="normal", text="다시 시도")
        else:
            status.set("설치가 완료됐습니다. 도우미가 정상 실행 중입니다.\n배차 웹의 기간 공유에서 ‘Outlook 초안 열기’를 눌러 주세요.\n메일은 Outlook에서 확인한 뒤 직접 보냅니다.")
            start.configure(text="설치 완료")

    def worker():
        try:
            install()
            error = None
        except (OSError, RuntimeError, subprocess.TimeoutExpired) as exc:
            error = str(exc) or "잠시 후 다시 시도해 주세요."
        root.after(0, done, error)

    def begin():
        start.configure(state="disabled")
        close.configure(state="disabled")
        status.set("설치 중입니다. 잠시만 기다려 주세요...")
        threading.Thread(target=worker, daemon=True).start()

    start = ttk.Button(buttons, text="설치 시작", command=begin)
    start.pack(side="left", padx=(0, 10))
    close = ttk.Button(buttons, text="닫기", command=root.destroy)
    close.pack(side="left")
    root.mainloop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
