"""Exercise a normal window close and an orderly tray exit on this test's own child only."""
import ctypes as ct
from ctypes import wintypes as wt
import os
from pathlib import Path
import subprocess as sp
import sys
import threading
import time
from unittest.mock import patch

def host():
    # Hidden HWND owned by this child, with a temporary desktop lock. Stop
    # independently on timeout even if the invoking test terminates early.
    timer=threading.Timer(19,os._exit,[9])
    timer.daemon=True
    timer.start()
    u=ct.WinDLL('user32',use_last_error=True)
    k=ct.WinDLL('kernel32',use_last_error=True)
    cb=ct.WINFUNCTYPE(ct.c_ssize_t,wt.HWND,wt.UINT,wt.WPARAM,wt.LPARAM)
    class WndClass(ct.Structure):
        _fields_=[('style',wt.UINT),('callback',cb),('clsBytes',ct.c_int),('wndBytes',ct.c_int),
                  ('instance',wt.HINSTANCE),('icon',wt.HICON),('cursor',wt.HANDLE),('bg',wt.HBRUSH),
                  ('menu',wt.LPCWSTR),('name',wt.LPCWSTR)]
    u.DefWindowProcW.argtypes=(wt.HWND,wt.UINT,wt.WPARAM,wt.LPARAM)
    u.DefWindowProcW.restype=ct.c_ssize_t
    k.GetModuleHandleW.restype=wt.HMODULE
    k.CreateFileW.restype=wt.HANDLE
    u.CreateWindowExW.restype=wt.HWND
    u.CreateWindowExW.argtypes=(wt.DWORD,wt.LPCWSTR,wt.LPCWSTR,wt.DWORD,ct.c_int,ct.c_int,ct.c_int,ct.c_int,
                               wt.HWND,wt.HMENU,wt.HINSTANCE,ct.c_void_p)
    @cb
    def handle(hwnd,msg,w,l):
        if msg==0x10:
            Path('hidden').touch()
            return 0
        if msg==0x11:
            Path('query').touch()
            return 1
        if msg==0x16 and w:
            Path('end').touch()
            u.PostQuitMessage(0)
            return 0
        return u.DefWindowProcW(hwnd,msg,w,l)
    instance=k.GetModuleHandleW(None)
    descriptor=WndClass(0,handle,0,0,instance,None,None,None,None,'RelayWindowFixture')
    if not u.RegisterClassW(ct.byref(descriptor)):raise ct.WinError(ct.get_last_error())
    hwnd=u.CreateWindowExW(0,descriptor.name,'Relay test only',0,0,0,64,64,None,None,instance,None)
    if not hwnd:raise ct.WinError(ct.get_last_error())
    f=k.CreateFileW('lockfile',0x40000000,0,None,2,0,None)
    if f==ct.c_void_p(-1).value:raise ct.WinError(ct.get_last_error())
    Path('handle').write_text(str(hwnd),'ascii')
    m=wt.MSG()
    while u.GetMessageW(ct.byref(m),None,0,0)>0:
        u.TranslateMessage(ct.byref(m))
        u.DispatchMessageW(ct.byref(m))

if __name__=='__main__' and sys.argv[1:]==['--child']:
    base=Path(os.environ['USERPROFILE']).resolve().parent
    if (not base.name.startswith('relay-fixture-') or
            Path.cwd().resolve()!=base/'profile-0'/'desktop' or Path('lockfile').exists()):
        raise SystemExit('Expected a fresh window fixture')
    host()
elif __name__=='__main__':
    if sys.argv[1:]!=['--fixture']:raise SystemExit('Pass --fixture to run')
    from fixtures import profile,sandbox
    gui=Path(sys.executable).with_name('pythonw.exe')
    if not gui.is_file():raise SystemExit('This test needs pythonw.exe next to python.exe')
    with sandbox() as (base,app,items):
        p=profile(base,items)
        root=p['dir']
        w=app.windows
        assert root.is_relative_to(base)
        with sp.Popen([str(gui),'-I','-B',str(Path(__file__).resolve()),'--child'],cwd=root,
                      creationflags=sp.CREATE_NO_WINDOW,stdin=sp.DEVNULL) as child:
            try:
                for _ in range(500):
                    if child.poll() is not None:raise AssertionError('Fixture startup failed')
                    if (root/'handle').is_file() and (root/'handle').stat().st_size:break
                    time.sleep(.01)
                hwnd=int((root/'handle').read_text('ascii'))
                assert hwnd and w.owner(hwnd)==child.pid
                assert w.desk.locked(root)
                with w.quit_app.watch(child.pid) as (_,instance):
                    created=(instance.started.dwHighDateTime<<32)|instance.started.dwLowDateTime
                def only_fixture(_):
                    assert child.poll() is None and w.owner(hwnd)==child.pid
                    return dict(ProcessId=child.pid,Created=created)
                def windows(pid):
                    assert pid==child.pid and w.owner(hwnd)==child.pid
                    return ([] if (root/'hidden').exists() else [(hwnd,pid)]),False
                with patch.object(w,'instance',only_fixture),patch.object(w,'visible',windows):
                    first=w.close(p,window_only=True)
                    print('window',first)
                    assert not first.get('warning') and (root/'hidden').exists() and child.poll() is None
                    assert w.desk.locked(root)
                    final=w.close(p)
                    print('tray',final)
                    assert not final.get('warning') and not w.desk.locked(root)
                assert child.wait(timeout=4)==0 and (root/'query').exists() and (root/'end').exists()
                print('PASS · Windows WM_CLOSE · tray lock retained · orderly exit · lock released')
            finally:
                if child.poll() is None:child.terminate()

