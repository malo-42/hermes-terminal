#!/usr/bin/env python3
"""Probe foreground_session.sh against fake `docker` processes in a PTY."""
import os
import pty
import subprocess
import time

FAKE = "/root/fakebin/docker"
os.makedirs("/root/fakebin", exist_ok=True)
src = "/root/fakebin/docker.c"
with open(src, "w") as f:
    f.write("#include <unistd.h>\nint main(void){ for(;;) pause(); }\n")
subprocess.run(["gcc", "-o", FAKE, src], check=True)

PROBE = "/workspace/hermes-terminal/src-tauri/src/foreground_session.sh"
TOKEN = "hermes-terminal-t1"


def probe(argv):
    pid, fd = pty.fork()
    if pid == 0:
        env = {
            "HERMES_TERMINAL_SESSION": TOKEN,
            "PATH": "/usr/bin:/bin",
            "TERM": "xterm-256color",
        }
        os.execve(argv[0], argv, env)
    time.sleep(0.4)
    out = subprocess.run(
        ["bash", PROBE, TOKEN], capture_output=True, text=True
    ).stdout.strip()
    os.close(fd)
    os.waitpid(pid, 0)
    return out


CASES = [
    (["docker", "exec", "-it", "hermes-x", "bash"], "container"),
    (["docker", "exec", "-it", "585cd7de1109", "bash"], "container"),
    (["docker", "exec", "-i", "-t", "hermes-x", "bash"], "container"),
    (["docker", "exec", "-e", "A=b", "-it", "hermes-x", "bash"], "container"),
    (["docker", "exec", "-d", "hermes-x", "sleep", "30"], "other"),
    (["docker", "exec", "hermes-x", "ls"], "other"),
    (["docker", "ps"], "other"),
    (["docker", "compose", "exec", "svc", "bash"], "container"),
    (["docker", "compose", "exec", "-it", "svc", "bash"], "container"),
    (["docker", "compose", "exec", "-T", "svc", "bash"], "other"),
    (["docker", "attach", "hermes-x"], "container"),
    (["docker", "run", "-it", "--rm", "ubuntu"], "container"),
    (["docker", "run", "-d", "ubuntu"], "other"),
    (["docker", "run", "ubuntu", "ls"], "other"),
]

failed = 0
for argv, expected in CASES:
    got = probe([FAKE] + argv[1:])
    ok = got == expected
    failed += 0 if ok else 1
    print(("PASS" if ok else "FAIL"), argv, "->", got, "(expected", expected + ")")
print("failures:", failed)
raise SystemExit(1 if failed else 0)
