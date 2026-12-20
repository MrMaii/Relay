"""Match an Electron main process to one profile, then request normal window actions."""
import ctypes as ct
from ctypes import wintypes as wt
import json
from pathlib import Path
import re
import time

import desktop as desk
import quit_app

user = ct.WinDLL('user32', use_last_error=True)
callback = ct.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
user.EnumWindows.argtypes = (callback, wt.LPARAM)
user.GetWindowThreadProcessId.argtypes = (wt.HWND, ct.POINTER(wt.DWORD))
user.GetClassNameW.argtypes = (wt.HWND, wt.LPWSTR, ct.c_int)
user.IsWindowVisible.argtypes = [wt.HWND]
user.IsWindowEnabled.argtypes = [wt.HWND]
user.IsIconic.argtypes = [wt.HWND]
user.ShowWindowAsync.argtypes = (wt.HWND, ct.c_int)
user.SetForegroundWindow.argtypes = [wt.HWND]
user.PostMessageW.argtypes = (wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)


def matches(row, profile):
    exe = Path(row.get('ExecutablePath') or '')
    cmd = row.get('CommandLine') or ''
    if not cmd or not exe.is_absolute() or re.search(r'(?:^|\s)"?--type(?:=|\s)',cmd,re.I):
        return False
    if profile['kind']=='codex':
        if not re.search(r'\\WindowsApps\\OpenAI\.Codex_[^\\]+\\app\\(?:ChatGPT|Codex)\.exe$',str(exe),re.I):
            return False
    elif not re.search(r'\\(?:Claude_[^\\]+\\(?:app\\)?|(?:Anthropic)?Claude\\(?:app-[^\\]+\\)?)Claude\.exe$',str(exe),re.I):
        return False
    paths = re.findall(r'(?:^|\s)"?--user-data-dir(?:=|\s+)(?:"([^"]+)"|([^"]+?)(?="\s|"$|\s--|$))',cmd,re.I)
    if not paths:
        return profile['main'] and '--user-data-dir' not in cmd.lower()
    return len(paths)==1 and Path((paths[0][0] or paths[0][1]).strip())==profile['dir']


def owner(hwnd):
    pid = wt.DWORD()
    user.GetWindowThreadProcessId(hwnd,ct.byref(pid))
    return pid.value


def instance(profile):
    raw = desk.run_ps('-Command', r"""
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$session=(Get-Process -Id $PID).SessionId
$rows=Get-CimInstance Win32_Process -Filter "SessionId=$session AND (Name='Claude.exe' OR Name='ChatGPT.exe' OR Name='Codex.exe')" |
    Where-Object { $_.CommandLine -notmatch '--type=' -and $_.ExecutablePath -notmatch '\\resources\\' } |
    Select-Object ProcessId,ExecutablePath,CommandLine,@{Name='Created';Expression={$_.CreationDate.ToFileTimeUtc()}}
ConvertTo-Json -InputObject @($rows) -Compress
""",timeout=10)
    rows=[r for r in json.loads(raw) if matches(r,profile)]
    if len(rows)>1:
        raise ValueError('有多个实例匹配这个账号，未操作任何窗口。请刷新后重试。')
    return rows[0] if rows else None


def visible(pid):
    handles=[]
    blocked=False
    @callback
    def visit(hwnd,_):
        nonlocal blocked
        if user.IsWindowVisible(hwnd) and owner(hwnd)==pid:
            name=ct.create_unicode_buffer(128)
            user.GetClassNameW(hwnd,name,len(name))
            if name.value=='Chrome_WidgetWin_1':
                handles.append((hwnd,pid))
                if not user.IsWindowEnabled(hwnd):blocked=True
            elif name.value=='#32770':
                blocked=True
        return True
    if not user.EnumWindows(visit,0):raise ct.WinError(ct.get_last_error())
    return handles,blocked


def find(profile):
    row=instance(profile)
    return visible(row['ProcessId'])[0] if row else []


def focus(p):
    for hwnd,pid in find(p):
        if owner(hwnd)==pid:
            if user.IsIconic(hwnd):
                user.ShowWindowAsync(hwnd,9)
            if user.SetForegroundWindow(hwnd):
                return True
    return False


def close(p,restart=False,on_restart=None,*,window_only=False):
    if window_only and restart:raise ValueError('重启需要先完全退出应用。')
    row=instance(p)
    suffix=' 本次未重启。' if restart else ''
    if not row:
        if not desk.locked(p['dir']):return dict(details='应用已退出。'+suffix,warning=restart)
        raise ValueError('目录仍被占用，无法确认所属实例，未操作其他账号。'+suffix)
    pid=row['ProcessId']
    with quit_app.watch(pid) as (handle,identity):
        stamp=identity.started.dwHighDateTime<<32 | identity.started.dwLowDateTime
        # WMI reports microseconds, GetProcessTimes reports 100 ns.
        if not row.get('Created') or abs(stamp-row['Created'])>=10:
            raise ValueError('实例已变化，请刷新后重试。')
        message='应用仍有窗口或提示框，请处理保存或退出提示后重试。'+suffix
        if not quit_app.ended(handle):
            handles,blocked=visible(pid)
            if blocked:return dict(details=message,warning=True)
            for hwnd,_ in handles:
                if quit_app.ended(handle):break
                if owner(hwnd)!=pid or not user.PostMessageW(hwnd,0x0010,0,0):
                    raise ValueError('窗口状态已变化，请刷新后重试。')
            # Let the normal close/save flow finish. A tray-only instance has no handles here.
            if handles:
                for _ in range(35):
                    if quit_app.ended(handle,100):break
                    remaining,blocked=visible(pid)
                    if blocked:return dict(details=message,warning=True)
                    if not remaining:break
                else:return dict(details=message,warning=True)
            if not quit_app.ended(handle,300):
                remaining,blocked=visible(pid)
                if remaining or blocked:return dict(details=message,warning=True)
                if window_only:return dict(details='没有可见窗口，应用仍在后台运行。需要释放账号时请选择「完全退出」。')
                try:
                    quit_app.request_exit(handle,identity)
                except OSError as exc:
                    if not quit_app.ended(handle,500):
                        return dict(details=f'应用未退出，Windows 返回错误 {exc.winerror}。未强制结束。'+suffix,warning=True)
            if not quit_app.ended(handle,5000):
                return dict(details='应用仍在后台运行，尚未确认退出。请稍后重试。'+suffix,warning=True)
    for _ in range(35):
        if not desk.locked(p['dir']):
            if restart:
                return dict(details=on_restart() if on_restart else desk.launch([p]))
            return dict(details='已完全退出，账号目录已释放。')
        time.sleep(.1)
    return dict(details='原进程已退出，账号目录仍被占用。请稍后重试。'+suffix,warning=True)
