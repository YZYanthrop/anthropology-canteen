"""Assemble the offline Windows 1.3.6 UAC test kit. Never package credentials or application data."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import zipfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
PRODUCT = "7c67d7537cd5955215d728fe0a9ecdf9e5645d13"
ARCHIVE = "67571fdb31c2e62d3033a46293ecb9329d778bbadd1b27b0aa364f75b13c83e1"
NAME = "Anthropology-Canteen-Windows-x64-v1.3.6-candidate"
HELPERS = ["register-windows-reminder.ps1", "elevate-windows-reminder.ps1",
           "inspect-windows-reminder.ps1", "windows-reminder-task-common.ps1"]


def digest(data):
    return hashlib.sha256(data).hexdigest()


def git(*args):
    return subprocess.check_output(["git", "-C", str(REPO), *args])


def at_product(path):
    return git("show", PRODUCT + ":" + path).replace(b"\r\n", b"\n")


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError("Unexpected source harness layout")
    return text.replace(old, new)


def assemble(archive, output):
    if archive.name != NAME + ".zip" or digest(archive.read_bytes()) != ARCHIVE:
        raise ValueError("Expected the exact verified Windows x64 candidate")
    tooling = git("rev-parse", "HEAD").decode().strip()
    git("merge-base", "--is-ancestor", PRODUCT, tooling)
    git("diff", "--exit-code", "HEAD", "--", "packaging/windows/reissue-acceptance")
    files = {}
    with zipfile.ZipFile(archive) as z:
        def fetch(path):
            return z.read(NAME + "/" + path)
        if json.loads(fetch("candidate.json").decode("utf-8-sig")) != {
                "version": "1.3.6", "sourceCommit": PRODUCT, "platform": "win32", "arch": "x64",
                "fullyVerified": False, "status": "unpublished-candidate"}:
            raise ValueError("Unexpected candidate identity")
        for path in ["runtime/node.exe", "runtime/LICENSE", "LICENSE", "RUNTIME-NOTICE.txt"]:
            files[path] = fetch(path)
        for path in ["reminder-scheduler.mjs", "reminder-utils.mjs", *["tools/" + n for n in HELPERS]]:
            files[path] = fetch(path)
            if files[path].replace(b"\r\n", b"\n") != at_product(path):
                raise ValueError("Unexpected scheduler source " + path)

    # Keep the live task and cancellation checks intact. The isolated machine
    # verifies its kit inventory instead of relying on a local Git checkout.
    original = "packaging/windows/reissue-acceptance/"
    files["native-state.ps1"] = at_product(original + "native-state.ps1")
    helper = at_product("packaging/macos/basic-acceptance/native-ui.mjs").decode()
    worker = helper[helper.index("export function offlineWorkerSource("):helper.index("export function parseDisabledState(")]
    files["offline-worker.mjs"] = worker.encode()
    driver = at_product(original + "uac.mjs").decode()
    driver = replace_once(driver, "../../macos/basic-acceptance/native-ui.mjs", "./offline-worker.mjs")
    driver = replace_once(driver,
        'await exec("git",["-C",source,"diff","--exit-code",sha,"--","reminder-scheduler.mjs","reminder-utils.mjs","tools"]);',
        'assert.equal(sha, "' + PRODUCT + '");\nassert.equal(source,dirname(fileURLToPath(import.meta.url)));')
    driver = replace_once(driver, '(await exec("git",["-C",source,"rev-parse","HEAD"])).stdout.trim()', json.dumps(tooling))
    files["uac.mjs"] = driver.encode()
    files["run-uac.ps1"] = (HERE / "run-uac.ps1").read_text(encoding="utf-8-sig").replace("\n", "\r\n").encode("utf-8-sig")
    files["START.cmd"] = (
        '@echo off\r\nsetlocal\r\n'
        '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile '
        '-ExecutionPolicy RemoteSigned -File "%~dp0run-uac.ps1"\r\n'
        'set "result=%errorlevel%"\r\npause\r\nexit /b %result%\r\n'
    ).encode()
    files["README.txt"] = (HERE / "UAC-KIT.md").read_text(encoding="utf-8").replace("\n", "\r\n").encode("utf-8-sig")
    manifest = {"product": PRODUCT, "tooling": tooling, "archiveSHA256": ARCHIVE,
                "files": {key: digest(value) for key, value in files.items()}}
    files["manifest.json"] = (json.dumps(manifest, indent=2) + "\n").encode()
    output.mkdir(parents=True, exist_ok=True)
    target = output / "Anthropology-Canteen-1.3.6-UAC-check.zip"
    with zipfile.ZipFile(target, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for name, data in sorted(files.items()):
            info = zipfile.ZipInfo("AC136-UAC/" + name)
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, data)
    with zipfile.ZipFile(target) as z:
        if z.testzip() or len(z.infolist()) != len(files):
            raise ValueError("Test kit integrity failure")
        for name, data in files.items():
            if z.read("AC136-UAC/" + name) != data:
                raise ValueError("Test kit mismatch")
    line = digest(target.read_bytes()) + "  " + target.name + "\n"
    with target.with_suffix(".zip.sha256").open("x", encoding="ascii", newline="\n") as stream:
        stream.write(line)
    print(line.strip())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    assemble(args.archive, args.output)
