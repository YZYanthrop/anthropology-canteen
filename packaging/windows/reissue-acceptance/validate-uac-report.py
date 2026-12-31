"""Validate a privacy-limited Windows UAC operator report against a local kit."""
import argparse
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
import zipfile

FIELDS = {
    "productSHA", "toolingSHA", "packageSHA256", "run", "startedUTC", "finishedUTC", "os",
    "node", "architecture", "isolatedAccountConfirmed", "humanChoicesConfirmed", "cancelNew",
    "noTaskAfterCancel", "registeredLimited", "enabledTriggers", "cancelUpdate", "oldXmlPreserved",
    "bothDataTreesPreserved", "taskAndProcessesAbsent", "workerInvocations",
}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def validate(report, manifest):
    require(isinstance(report, dict) and set(report) == FIELDS, "Unexpected or missing report fields")
    for key, field in [("product", "productSHA"), ("tooling", "toolingSHA"), ("archiveSHA256", "packageSHA256")]:
        require(manifest[key] == report[field], "Report belongs to different product, kit or package")
    require(report["humanChoicesConfirmed"] == ["No", "Yes", "No", "Yes"], "Incomplete human observations")
    require(report["architecture"] == "x64" and report["node"] == "v24.14.0", "Unexpected runtime")
    require(re.fullmatch(r"[a-f0-9]{32}", report["run"]), "Invalid run identifier")
    require(re.fullmatch(r"\d+(?:\.\d+){1,3}", report["os"]), "Invalid OS version")
    times = [report[k] for k in ["startedUTC","finishedUTC"]]
    require(all(t.endswith("Z") for t in times) and datetime.fromisoformat(times[0]) < datetime.fromisoformat(times[1]),
            "Invalid test interval")
    for field in ["isolatedAccountConfirmed", "cancelNew", "noTaskAfterCancel", "registeredLimited",
                  "cancelUpdate", "oldXmlPreserved", "bothDataTreesPreserved", "taskAndProcessesAbsent"]:
        require(report[field] is True, field + " not verified")
    require(sorted(report["enabledTriggers"]) == ["MSFT_TaskDailyTrigger", "MSFT_TaskLogonTrigger"], "Wrong triggers")
    require(type(report["workerInvocations"]) is int and report["workerInvocations"] == 0, "Worker ran")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kit", type=Path)
    parser.add_argument("report", type=Path)
    options = parser.parse_args()
    require(options.report.stat().st_size <= 8192, "Do not import private diagnostic logs")
    with zipfile.ZipFile(options.kit) as archive:
        metadata = json.loads(archive.read("AC136-UAC/manifest.json"))
    validate(json.loads(options.report.read_text(encoding="utf-8-sig")), metadata)
    print("Operator report matches kit and all checks. Retain the operator's confirmation with the report.")
    print("Report SHA256", hashlib.sha256(options.report.read_bytes()).hexdigest())
