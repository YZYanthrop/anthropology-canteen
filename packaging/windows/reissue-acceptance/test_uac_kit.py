"""Offline-only tests for the UAC test packager and report reader. No task access."""
import importlib.util
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


kit = load("build-uac-kit")
reports = load("validate-uac-report")


class Tests(unittest.TestCase):
    def test_reject_wrong_package_before_extraction(self):
        with TemporaryDirectory() as directory:
            source = Path(directory) / (kit.NAME + ".zip")
            source.write_bytes(b"not a candidate")
            with self.assertRaises(ValueError):
                kit.assemble(source, Path(directory) / "out")
            self.assertFalse((Path(directory) / "out").exists())

    def test_git_adapter_requires_one_exact_site(self):
        for value in ["missing", "two two"]:
            with self.assertRaises(ValueError):
                kit.replace_once(value, "two", "x")

    def test_partial_or_private_report_is_rejected(self):
        metadata = dict(product="sample", tooling="unit", archiveSHA256="dummy")
        sample = dict(productSHA="sample", toolingSHA="unit", packageSHA256="dummy",
                      run="a"*32, startedUTC="2000-01-01T10:00:00Z", finishedUTC="2000-01-01T10:00:01Z",
                      os="0.0", node="v24.14.0", architecture="x64", isolatedAccountConfirmed=True,
                      humanChoicesConfirmed=["No","Yes","No","Yes"], cancelNew=True, noTaskAfterCancel=True,
                      registeredLimited=True, enabledTriggers=["MSFT_TaskLogonTrigger","MSFT_TaskDailyTrigger"],
                      cancelUpdate=True, oldXmlPreserved=True, bothDataTreesPreserved=True,
                      taskAndProcessesAbsent=True, workerInvocations=0)
        reports.validate(sample, metadata)
        for key in sample:
            with self.subTest(missing=key), self.assertRaises(ValueError):
                reports.validate({k:v for k,v in sample.items() if k != key}, metadata)
            if sample[key] is True:
                with self.subTest(failed=key), self.assertRaises(ValueError):
                    reports.validate({**sample, key:False}, metadata)
        for patch in [dict(productSHA="old"), dict(toolingSHA="incorrect"), dict(packageSHA256="other"),
                      dict(workerInvocations=1), dict(workerInvocations=False), dict(path="private"),
                      dict(enabledTriggers=[]), dict(humanChoicesConfirmed=["Yes"]),
                      dict(finishedUTC=sample["startedUTC"])]:
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                reports.validate({**sample, **patch}, metadata)


if __name__ == "__main__":
    unittest.main()
