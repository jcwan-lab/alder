"""Atomic no-clobber rename relative to open parent directories."""

import ctypes
import errno
import os
import sys

from .errors import TargetConflictError


def rename_exclusive(src_fd: int, src: str, dst_fd: int, dst: str) -> None:
    # os.rename / os.replace on POSIX would overwrite a racing destination.
    libc = ctypes.CDLL(None, use_errno=True)
    if sys.platform == "darwin":
        name, flag = "renameatx_np", 0x04  # RENAME_EXCL
    elif sys.platform == "linux":
        name, flag = "renameat2", 0x01  # RENAME_NOREPLACE
    else:
        raise OSError(errno.ENOTSUP, "Exclusive rename unavailable")
    fn = getattr(libc, name, None)
    if fn is None:
        raise OSError(errno.ENOTSUP, "Exclusive rename unavailable")
    fn.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    fn.restype = ctypes.c_int
    if fn(src_fd, os.fsencode(src), dst_fd, os.fsencode(dst), flag):
        code = ctypes.get_errno()
        if code in (errno.EEXIST, errno.ENOTEMPTY):
            raise TargetConflictError(dst)
        raise OSError(code, os.strerror(code))
