#!/usr/bin/env python3
"""测试服务器专用 PTY 桥：用真实伪终端运行 bash/sh，提供真实行编辑、回显、Ctrl-C 与退出行为。

stdio:
  fd 0 (stdin)  -> PTY master 输入
  fd 1 (stdout) <- PTY master 输出（原始终端字节）
  fd 3 (pipe)   -> 控制通道，接收 ASCII 行 "cols rows\\n" 调整 TIOCSWINSZ

不使用任何第三方 Python 包，也不依赖 node-pty 原生编译。
"""
import fcntl
import os
import select
import signal
import struct
import sys
import termios


def set_winsize(fd, cols, rows):
    cols = max(1, min(1000, int(cols)))
    rows = max(1, min(1000, int(rows)))
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def main():
    cols = int(sys.argv[1]) if len(sys.argv) > 1 else 80
    rows = int(sys.argv[2]) if len(sys.argv) > 2 else 24

    master, slave = os.openpty()
    set_winsize(master, cols, rows)

    pid = os.fork()
    if pid == 0:
        try:
            os.setsid()
            fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
            os.dup2(slave, 0)
            os.dup2(slave, 1)
            os.dup2(slave, 2)
            if slave > 2:
                os.close(slave)
            os.close(master)
            os.environ["TERM"] = "xterm-256color"
            os.environ["PS1"] = "dev@fragment:\\w$ "
            os.chdir(os.path.expanduser("~"))  # 与真实 SSH 登录一样落在家目录
            shell = "/bin/bash" if os.path.exists("/bin/bash") else "/bin/sh"
            os.execv(shell, [shell, "--norc", "--noprofile", "-i"] if "bash" in shell else [shell, "-i"])
        except Exception:
            os._exit(127)

    os.close(slave)
    os.set_blocking(master, False)
    os.set_blocking(0, False)
    ctrl_fd = 3 if len(sys.argv) <= 3 else -1
    try:
        os.fstat(ctrl_fd)
        os.set_blocking(ctrl_fd, False)
    except OSError:
        ctrl_fd = -1

    ctrl_buf = b""
    exit_status = 0
    running = True

    def on_sigterm(signum, frame):
        nonlocal running
        running = False
        try:
            os.killpg(pid, signal.SIGHUP)
        except OSError:
            pass

    signal.signal(signal.SIGTERM, on_sigterm)
    signal.signal(signal.SIGINT, on_sigterm)

    while running:
        rlist = [master, 0]
        if ctrl_fd >= 0:
            rlist.append(ctrl_fd)
        try:
            ready, _, _ = select.select(rlist, [], [], 0.2)
        except InterruptedError:
            continue

        if master in ready:
            try:
                data = os.read(master, 65536)
                if data:
                    sys.stdout.buffer.write(data)
                    sys.stdout.buffer.flush()
            except OSError:
                break

        if 0 in ready:
            try:
                data = os.read(0, 65536)
                if data:
                    os.write(master, data)
                else:
                    # stdin EOF：关闭主控端输入，让 shell 感知 EOF
                    try:
                        os.kill(pid, signal.SIGHUP)
                    except OSError:
                        pass
                    break
            except OSError:
                break

        if ctrl_fd >= 0 and ctrl_fd in ready:
            try:
                data = os.read(ctrl_fd, 4096)
                if data:
                    ctrl_buf += data
                    while b"\n" in ctrl_buf:
                        line, ctrl_buf = ctrl_buf.split(b"\n", 1)
                        parts = line.decode("ascii", "ignore").split()
                        if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
                            set_winsize(master, int(parts[0]), int(parts[1]))
                            try:
                                os.kill(pid, signal.SIGWINCH)
                            except OSError:
                                pass
            except OSError:
                ctrl_fd = -1

        done_pid, status = os.waitpid(pid, os.WNOHANG)
        if done_pid == pid:
            exit_status = os.waitstatus_to_exitcode(status)
            # 排空 PTY 中残留输出
            while True:
                try:
                    tail = os.read(master, 65536)
                    if not tail:
                        break
                    sys.stdout.buffer.write(tail)
                except OSError:
                    break
            sys.stdout.buffer.flush()
            running = False

    try:
        os.close(master)
    except OSError:
        pass
    sys.exit(max(0, exit_status if exit_status >= 0 else 0))


if __name__ == "__main__":
    main()
