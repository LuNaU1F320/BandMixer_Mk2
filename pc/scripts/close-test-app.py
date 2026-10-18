"""Gracefully close only a known BandMixer validation process via WM_CLOSE."""
import ctypes
from ctypes import wintypes
from pathlib import Path
import sys
pid = int(sys.argv[1])
kernel = ctypes.windll.kernel32; user = ctypes.windll.user32
kernel.OpenProcess.restype = wintypes.HANDLE
kernel.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
handle = kernel.OpenProcess(0x1000, False, pid)
buffer = ctypes.create_unicode_buffer(32768); size = wintypes.DWORD(len(buffer))
assert kernel.QueryFullProcessImageNameW(handle, 0, buffer, ctypes.byref(size))
expected = Path(__file__).resolve().parents[1] / "src-tauri/target/debug/bandmixer-mk2.exe"
assert Path(buffer.value).resolve() == expected.resolve(), buffer.value
kernel.CloseHandle.argtypes = [wintypes.HANDLE]; kernel.CloseHandle(handle)
callback_type = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
user.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
user.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
windows = []
@callback_type
def callback(hwnd, unused):
    owner = wintypes.DWORD(); user.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
    if owner.value == pid: windows.append(hwnd)
    return True
user.EnumWindows(callback, 0)
for hwnd in windows: user.PostMessageW(hwnd, 0x0010, 0, 0)
assert windows, "No window owned by the test process"
print("WM_CLOSE sent to validation PID", pid)
