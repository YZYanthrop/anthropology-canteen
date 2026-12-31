"""Coordinate native candidate acceptance with immutable package and separate test source."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import platform
import sys
from common import checkout, run, save, tools
from execution import PLATFORMS, validate, require


def digest(path):
    with path.open("rb") as stream: return hashlib.file_digest(stream,"sha256").hexdigest()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ["source","packages","scratch","reports"]: parser.add_argument("--"+name,required=True,type=Path)
    parser.add_argument("--platform",required=True,choices=PLATFORMS)
    parser.add_argument("--cleanup",action="store_true")
    args=parser.parse_args()
    source,packages,scratch,reports=[x.resolve() for x in (args.source,args.packages,args.scratch,args.reports)]
    acceptance=Path(__file__).resolve().parents[2]
    config=validate(json.loads((Path(__file__).with_name("execution.json")).read_text()),os.environ.get("GITHUB_SHA"))
    sha=config["productSHA"]
    target=PLATFORMS[args.platform]
    archive=packages/(target["root"]+".zip")
    require(args.platform in config["platforms"],"Unselected platform")
    require(sys.platform==target["platform"] and platform.machine().lower() in ({"x64":["amd64","x86_64"],"arm64":["arm64","aarch64"]}[target["arch"]]),"Native runner platform or architecture differs")
    reports.mkdir(parents=True,exist_ok=True)
    basic=acceptance/"packaging/macos/basic-acceptance/run.py"
    windows=acceptance/"packaging/windows/reissue-acceptance/run.py"
    common=["--source",source,"--product-sha",sha,"--scratch",scratch,"--reports",reports/"acceptance"]
    result={"productSHA":sha,"testSHA":os.environ.get("GITHUB_SHA"),"workflowSHA":os.environ.get("GITHUB_SHA"),"runID":os.environ.get("GITHUB_RUN_ID"),"runAttempt":os.environ.get("GITHUB_RUN_ATTEMPT"),"sourceBranch":"codex/v1.3.6-candidate","platform":target["platform"],"arch":target["arch"],"mode":config["mode"],"scope":config["scope"],"selection":config,"phases":[],"fullyVerified":False,"releaseAuthorizedByThisScript":False}
    probe_dir=Path(str(scratch)+"-probe")
    probe_root=probe_dir/target["root"]
    runtime=probe_root/("runtime/node.exe" if sys.platform=="win32" else "runtime/bin/node")
    probe=acceptance/"packaging/reissue/check-package.mjs"
    def phase(name,command,timeout,cwd=source):
        code=run(command,reports/(name+".log"),cwd=cwd,timeout=timeout)
        result["phases"].append({"name":name,"exitCode":code,"status":"pass" if code==0 else "fail"})
        return code
    try:
        if args.cleanup:
            if (probe_dir/"owner.json").exists():
                phase("probe-cleanup",[runtime,probe,"cleanup",probe_root,sha],240)
            if target["platform"]=="win32":
                phase("final-cleanup",[sys.executable,"-B",windows,"--cleanup-only","--package",archive,*common],300)
            else:
                phase("final-cleanup",[sys.executable,"-B",basic,"--full-candidate","--cleanup","--arch",target["arch"],*common],300)
                phase("native-smoke-final-cleanup",[sys.executable,"-B",acceptance/"packaging/macos/smoke-cleanup.py","--manifest",reports/"native-smoke/smoke-owned.json","--report",reports/"native-smoke/smoke-cleanup-final.json"],180)
        else:
            checkout(source,sha)
            _,_,result["toolchain"]=tools(source)
            require(sorted(p.name for p in packages.glob("*.zip*"))==sorted([archive.name,archive.name+".sha256"]),"Expected exactly original ZIP and sidecar")
            before=digest(archive)
            result["package"]={"name":archive.name,"sha256":before,"size":archive.stat().st_size,"sidecarSHA256":digest(Path(str(archive)+".sha256"))}
            sidecar=Path(str(archive)+".sha256").read_text(encoding="utf-8-sig").split()
            require(len(sidecar)==2 and sidecar[0].lower()==before and sidecar[1].lstrip("*")==archive.name,"Candidate SHA256 or filename differs")
            if config["mode"]=="build" or "package-probe" in config["macSuites"]:
                require(not probe_dir.exists(),"Expected fresh candidate probe workspace")
                spec=importlib.util.spec_from_file_location("probe_zip",acceptance/"packaging/macos/acceptance-v134/run.py")
                helper=importlib.util.module_from_spec(spec); spec.loader.exec_module(helper)
                require(helper.extract_zip(archive,probe_dir)==probe_root and not (probe_root/"data").exists(),"Invalid probe package")
                for module in ["portable-server.mjs","reminder-worker.mjs","reminder-utils.mjs","reminder-scheduler.mjs","reminder-mail.mjs"]:
                    require((probe_root/module).read_bytes()==(source/module).read_bytes(),"Probe source mismatch: "+module)
                phase("package-probe",[runtime,probe,"probe",probe_root,sha],540)
                if config["mode"]=="build":
                    phase("package-performance",[runtime,"--expose-gc",acceptance/"tests/performance/repair.mjs"],600,probe_root)
            if target["platform"]=="win32":
                selection=["--smoke-only"] if config.get("windowsSmokeOnly") else []
                phase("windows-acceptance",[sys.executable,"-B",windows,"--package",archive,*common,*selection],3000)
            else:
                suites=[x for x in config["macSuites"] if x not in {"native-smoke","package-probe"}]
                if suites:
                    phase("macos-acceptance",[sys.executable,"-B",basic,"--full-candidate","--arch",target["arch"],"--candidate",archive,*common,"--suites",*suites],2400)
                if "native-smoke" in config["macSuites"]:
                    require(phase("smoke-tool-regressions",[sys.executable,"-B",acceptance/"packaging/macos/test_smoke_completion.py"],120)==0,"Smoke completion regressions failed")
                    spec=importlib.util.spec_from_file_location("zip_helper",acceptance/"packaging/macos/acceptance-v134/run.py")
                    helper=importlib.util.module_from_spec(spec); spec.loader.exec_module(helper)
                    extracted=helper.extract_zip(archive,scratch.parent/(scratch.name+"-smoke-archive"))
                    phase("native-smoke",["bash",acceptance/"packaging/macos/smoke-test.sh",extracted,archive,target["arch"],reports/"native-smoke"],480)
                    spec=importlib.util.spec_from_file_location("smoke_result",acceptance/"packaging/macos/smoke_result.py")
                    completion=importlib.util.module_from_spec(spec);spec.loader.exec_module(completion)
                    receipt=json.loads((reports/"native-smoke/smoke-result.json").read_text())
                    completion.validate(receipt,sha,target["arch"],before)
                    require(receipt.get("testSHA")==os.environ.get("GITHUB_SHA") and receipt.get("runID")==os.environ.get("GITHUB_RUN_ID"),"Native smoke completion belongs to another test/run")
                    result["nativeSmokeCompletion"]=receipt
            require(digest(archive)==before,"Final package bytes changed during acceptance")
            checkout(source,sha)
    except Exception as error:
        result["error"]=str(error)
    result["selectedPhasesPassed"]=bool(result["phases"]) and not result.get("error") and all(p["status"]=="pass" for p in result["phases"])
    result["notCovered"]=["Manual Finder/Gatekeeper","Real login/logout, sleep/wake, full reboot","Unsafe isolated scheduler query ACL","Alternate administrator identity","Real email and providers"]
    result["localUACCancellation"]="Separate coordinated local evidence required; cloud success does not waive this gate"
    save(reports/("cleanup-coordinator.json" if args.cleanup else "native-coordinator.json"),result)
    return int(not result["selectedPhasesPassed"])

if __name__=="__main__": sys.exit(main())
