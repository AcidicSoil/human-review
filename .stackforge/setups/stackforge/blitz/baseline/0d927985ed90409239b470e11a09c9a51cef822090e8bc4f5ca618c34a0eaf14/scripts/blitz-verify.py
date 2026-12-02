#!/usr/bin/env python3
"""Run trusted Blitz collections and emit a secret-free verification summary."""

import argparse
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path


def emit(outcome, **fields):
    print(json.dumps({"outcome": outcome, **fields}))
    return {"passed": 0, "failed": 1, "blocked": 2}[outcome]


def summarize(report, returncode):
    if not isinstance(report, dict) or not isinstance(report.get("results"), list):
        return emit("blocked", reason="invalid Blitz report")
    results = report["results"]
    if not results:
        return emit("failed", reason="empty collection", requests=0)
    if any(not isinstance(row, dict) for row in results):
        return emit("blocked", reason="invalid Blitz result")
    assertions = 0
    failed = 0
    negative = 0
    for row in results:
        tests = row.get("test_results")
        if not isinstance(tests, list) or any(not isinstance(t, dict) for t in tests):
            return emit("blocked", reason="invalid assertion results")
        assertions += len(tests)
        if (
            row.get("passed") is not True
            or row.get("error")
            or not tests
            or any(t.get("passed") is not True for t in tests)
        ):
            failed += 1
        if (
            isinstance(row.get("status"), int)
            and row["status"] >= 400
            and tests
            and all(t.get("passed") is True for t in tests)
        ):
            negative += 1
    return emit(
        "failed" if failed or returncode else "passed",
        requests=len(results),
        assertions=assertions,
        failed_requests=failed,
        expected_error_candidates=negative,
        blitz_exit=returncode,
    )


def verify(binary, collection, environment, timeout):
    if not collection.is_file() or (environment and not environment.is_file()):
        return emit("blocked", reason="collection or environment file missing")
    command = [binary, "run", str(collection.resolve()), "--reporter", "json"]
    if environment:
        command += ["--env", str(environment.resolve())]
    try:
        with tempfile.TemporaryDirectory(prefix="blitz-verify-") as data:
            env = dict(os.environ, XDG_DATA_HOME=data, BLITZ_SECRETS="memory")
            result = subprocess.run(
                command,
                env=env,
                capture_output=True,
                text=True,
                timeout=timeout,
                check=False,
            )
        return summarize(json.loads(result.stdout), result.returncode)
    except subprocess.TimeoutExpired:
        return emit("blocked", reason="Blitz execution timed out")
    except (OSError, ValueError):
        return emit("blocked", reason="Blitz could not produce a valid JSON report")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("doctor")
    run = sub.add_parser("verify")
    run.add_argument("collection", type=Path)
    run.add_argument("--env", type=Path)
    run.add_argument("--timeout", type=int, default=60)
    args = parser.parse_args()
    binary = shutil.which("blitz")
    if not binary:
        return emit("blocked", reason="Blitz not installed or not on PATH")
    if args.command == "doctor":
        try:
            result = subprocess.run(
                [binary, "help"], capture_output=True, timeout=10, check=False
            )
            return (
                emit("passed")
                if result.returncode == 0
                else emit("blocked", reason="Blitz CLI unavailable")
            )
        except (OSError, subprocess.TimeoutExpired):
            return emit("blocked", reason="Blitz CLI unavailable")
    if args.timeout <= 0:
        parser.error("--timeout must be positive")
    return verify(binary, args.collection, args.env, args.timeout)


if __name__ == "__main__":
    raise SystemExit(main())
