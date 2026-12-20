"""Ask Windows to end one desktop application, even when it has no visible window."""
import ctypes as ct
from ctypes import wintypes as wt
from contextlib import contextmanager

kernel=ct.WinDLL('kernel32',use_last_error=True)
rm=ct.WinDLL('rstrtmgr',use_last_error=True)
ptr=ct.POINTER
kernel.OpenProcess.argtypes=(wt.DWORD,wt.BOOL,wt.DWORD)
kernel.OpenProcess.restype=wt.HANDLE
kernel.GetProcessTimes.argtypes=(wt.HANDLE,)+(ptr(wt.FILETIME),)*4
kernel.WaitForSingleObject.argtypes=(wt.HANDLE,wt.DWORD)
kernel.WaitForSingleObject.restype=wt.DWORD
kernel.CloseHandle.argtypes=(wt.HANDLE,)


class Instance(ct.Structure):
    _fields_=[('pid',wt.DWORD),('started',wt.FILETIME)]


class ProcessInfo(ct.Structure):
    _fields_=[('process',Instance),('name',wt.WCHAR*256),('service',wt.WCHAR*64),
              ('kind',ct.c_int),('status',wt.ULONG),('session',wt.DWORD),('restartable',wt.BOOL)]


rm.RmStartSession.argtypes=(ptr(wt.DWORD),wt.DWORD,wt.LPWSTR)
rm.RmRegisterResources.argtypes=(wt.DWORD,wt.UINT,ct.c_void_p,wt.UINT,ptr(Instance),wt.UINT,ct.c_void_p)
rm.RmGetList.argtypes=(wt.DWORD,ptr(wt.UINT),ptr(wt.UINT),ptr(ProcessInfo),ptr(wt.DWORD))
rm.RmShutdown.argtypes=(wt.DWORD,wt.ULONG,ct.c_void_p)
rm.RmEndSession.argtypes=(wt.DWORD,)


def check(error):
    if error:raise ct.WinError(error)


@contextmanager
def watch(pid):
    # SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION. No terminate rights.
    handle=kernel.OpenProcess(0x101000,False,pid)
    if not handle:raise ct.WinError(ct.get_last_error())
    try:
        times=[wt.FILETIME() for _ in range(4)]
        if not kernel.GetProcessTimes(handle,*map(ct.byref,times)):raise ct.WinError(ct.get_last_error())
        yield handle,Instance(pid,times[0])
    finally:
        kernel.CloseHandle(handle)


def ended(handle,ms=0):
    state=kernel.WaitForSingleObject(handle,ms)
    if state not in (0,258):raise ct.WinError(ct.get_last_error())
    return state==0


def request_exit(handle,instance):
    if ended(handle):return
    session=wt.DWORD()
    check(rm.RmStartSession(ct.byref(session),0,ct.create_unicode_buffer(33)))
    try:
        # Register exactly one PID + creation time. No shared files or executable names.
        check(rm.RmRegisterResources(session,0,None,1,ct.byref(instance),0,None))
        needed,used,reason=wt.UINT(),wt.UINT(1),wt.DWORD()
        info=ProcessInfo()
        error=rm.RmGetList(session,ct.byref(needed),ct.byref(used),ct.byref(info),ct.byref(reason))
        if ended(handle):return
        if error or reason.value or used.value!=1 or bytes(info.process)!=bytes(instance) or info.kind not in (0,1,2):
            raise ValueError('无法核实唯一的桌面实例，已取消退出。')
        # No RmForceShutdown. Windows lets the app decline an orderly shutdown.
        check(rm.RmShutdown(session,0,None))
    finally:
        rm.RmEndSession(session)

