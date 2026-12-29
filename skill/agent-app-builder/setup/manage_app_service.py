"""Start and interrogate only the active, verified per-user app worker."""
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import time

from utils.app_files import HOME, platform_name, read, require, verify_file, write


def socket_path(base):
    directory = HOME / "run"
    directory.mkdir(mode=0o700, exist_ok=True, parents=True)
    require(not directory.is_symlink() and directory.stat().st_uid == os.getuid(), "Unsafe socket directory.")
    directory.chmod(0o700)
    path = directory / (base.name + ".sock")
    require(len(os.fsencode(path)) < 104, "Set a shorter AGENT_APPS_HOME for private service sockets.")
    return path


def exchange(base, state, action):
    payload = (state["token"] + " " + action + "\n").encode()
    require(len(payload) <= 16384 and "\n" not in action and "\r" not in action, "Expected one short command.")
    with socket.socket(socket.AF_UNIX) as client:
        client.settimeout(1)
        client.connect(str(socket_path(base)))
        client.sendall(payload)
        with client.makefile("rb") as response:
            line = response.readline(16385)
            require(len(line) <= 16384 and line.endswith(b"\n"), "Malformed service response.")
            return json.loads(line)


def status(base):
    record = base / "process.json"
    if not record.exists():
        return {"state": "stopped"}
    state = read(record)
    try:
        info = exchange(base, state, "status")
        require(info["pid"] == state["pid"] and info["version"] == state["version"]
                and info["protocol"] == 1, "The service returned an unexpected identity.")
    except (OSError, ValueError, KeyError):
        try:
            os.kill(state["pid"], 0)
        except ProcessLookupError:
            return {"state": "stopped"}
        return {"state": "unreachable", "pid": state["pid"]}
    return {"state": "running", "id": state["id"], "pid": state["pid"], "version": info["version"],
            "uptime": info.get("uptime"), "tasks": info.get("tasks")}


def stop(base):
    live = status(base)
    record = base / "process.json"
    require(live["state"] != "unreachable", "Cannot authenticate the service. No process was killed.")
    if live["state"] == "running":
        require(exchange(base, read(record), "stop").get("stopping") is True, "Stop was refused.")
        for _ in range(100):
            if not socket_path(base).exists():
                break
            time.sleep(0.02)
        require(not socket_path(base).exists(), "The service has not stopped yet.")
    elif record.is_file() and socket_path(base).is_socket():
        socket_path(base).unlink()
    record.unlink(missing_ok=True)
    return {"state": "stopped"}


def start(base, active):
    worker = active["manifest"]["components"].get("daemon")
    require(worker and worker["platform"] == platform_name(), "This release has no compatible service.")
    binary = base / "versions" / active["id"] / "daemon"
    verify_file(binary, worker)
    live = status(base)
    if live["state"] == "running" and live["id"] == active["id"]:
        return live
    require(live["state"] == "stopped", "Stop the previous service before starting a new one.")
    stop(base)
    path = socket_path(base)
    require(not path.exists() and not path.is_symlink(), "A different service owns this socket.")
    state = base / "state"
    state.mkdir(mode=0o700, exist_ok=True)
    token = secrets.token_hex(32)
    env = {"PATH": "/usr/bin:/bin", "HOME": str(state), "AGENT_APP_SOCKET": str(path),
           "AGENT_APP_TOKEN": token, "AGENT_APP_STATE": str(state)}
    with (base / "worker.log").open("ab") as log:
        proc = subprocess.Popen([binary], env=env, cwd=state, start_new_session=True,
                                stdin=subprocess.DEVNULL, stdout=log, stderr=log)
    record = base / "process.json"
    try:
        write(record, {"pid": proc.pid, "id": active["id"], "version": worker["version"], "token": token})
        for _ in range(100):
            if proc.poll() is not None:
                break
            if path.is_socket():
                live = status(base)
                if live["state"] == "running":
                    return live
            time.sleep(0.025)
        raise RuntimeError("The service failed its health check. See " + str(base / "worker.log"))
    except BaseException:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
        record.unlink(missing_ok=True)
        if path.is_socket():
            path.unlink()
        raise
