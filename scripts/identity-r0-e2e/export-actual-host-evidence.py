"""Export closed public Identity TEST evidence from this workflow's uploaded artifact.

The existing Python standard-library ZIP, CRC and bounded GitHub GET path is
retained from the reviewed read-only recovery. This fixture owns only evidence
transport. It never runs the archive, installs dependencies or replays a test.
"""
import base64
import hashlib
import io
import json
import os
import re
import secrets
import stat
import struct
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
import zlib
from pathlib import Path, PurePosixPath

ALLOWED_MEMBERS = set(["database-census.json","joint-gettok-source-after.json","joint-gettok-source-before.json","joint-qualification.json","joint/browser-result.json","joint/manifest.json","joint/native-result.json","joint/screens/gettok-admitted.png","joint/screens/gettok-denied.png","joint/screens/reviewrouter-admitted.png","joint/screens/reviewrouter-denied.png","manifest.json","native-phases.json","native-results.json","ordinary-lifecycle-postgres.json","runtime/manifest.json","runtime/native-result.json","runtime/native/browser-progress.json","runtime/native/manifest.json","runtime/native/next-env.d.ts","runtime/native/screens/connected-1440-dark.png","runtime/native/screens/connected-1440-light.png","runtime/native/screens/connected-390-dark.png","runtime/native/screens/connected-390-light.png","runtime/native/screens/connected-900-dark.png","runtime/native/screens/connected-900-light.png","runtime/native/screens/missing-1440-dark.png","runtime/native/screens/missing-1440-light.png","runtime/native/screens/missing-390-dark.png","runtime/native/screens/missing-390-light.png","runtime/native/screens/missing-900-dark.png","runtime/native/screens/missing-900-light.png","runtime/native/screens/signout-error-1440-dark.png","runtime/native/screens/signout-error-1440-light.png","runtime/native/screens/signout-error-390-dark.png","runtime/native/screens/signout-error-390-light.png","runtime/native/screens/signout-error-900-dark.png","runtime/native/screens/signout-error-900-light.png","runtime/native/source-after.json","runtime/native/source-before.json","runtime/screens/central-connections.png","runtime/screens/central-dashboard.png","runtime/screens/central-home.png","runtime/screens/restart-denied.png","runtime/source-after.json","runtime/source-inputs.json","source-after.json","source-before.json","typegen-source.json"])
REQUIRED_MEMBERS = {"manifest.json", "native-results.json", "database-census.json"}
JSON_NAMES = ["manifest.json","native-results.json","native-phases.json","database-census.json","ordinary-lifecycle-postgres.json","runtime/native-result.json","runtime/manifest.json","runtime/native/manifest.json","runtime/native/browser-progress.json","joint-qualification.json","joint/native-result.json","joint/browser-result.json","joint/manifest.json"]
PNG_NAMES = ["joint/screens/gettok-admitted.png","joint/screens/gettok-denied.png","joint/screens/reviewrouter-admitted.png","joint/screens/reviewrouter-denied.png","runtime/native/screens/connected-1440-dark.png","runtime/native/screens/connected-1440-light.png","runtime/native/screens/connected-390-dark.png","runtime/native/screens/connected-390-light.png","runtime/native/screens/connected-900-dark.png","runtime/native/screens/connected-900-light.png","runtime/native/screens/missing-1440-dark.png","runtime/native/screens/missing-1440-light.png","runtime/native/screens/missing-390-dark.png","runtime/native/screens/missing-390-light.png","runtime/native/screens/missing-900-dark.png","runtime/native/screens/missing-900-light.png","runtime/native/screens/signout-error-1440-dark.png","runtime/native/screens/signout-error-1440-light.png","runtime/native/screens/signout-error-390-dark.png","runtime/native/screens/signout-error-390-light.png","runtime/native/screens/signout-error-900-dark.png","runtime/native/screens/signout-error-900-light.png","runtime/screens/central-connections.png","runtime/screens/central-dashboard.png","runtime/screens/central-home.png","runtime/screens/restart-denied.png"]
SOCIAL_PNG_NAMES = [
    "runtime/screens/social-signin-" + str(width) + "-" + theme + ".png"
    for width in (390, 1440) for theme in ("light", "dark")
]
ADOPTION_PNG_NAMES = [
    "runtime/screens/adoption-native-proof.png",
    "runtime/screens/adoption-connected.png",
]
BROKER_JOINT_JSON_NAMES = [
    "joint-" + provider + "/" + name
    for provider in ("github", "google")
    for name in ("browser-result.json", "native-result.json", "manifest.json")
]
BROKER_JOINT_PNG_NAMES = [
    "joint-" + provider + "/screens/" + name + ".png"
    for provider in ("github", "google")
    for name in ("reviewrouter-admitted", "gettok-admitted", "reviewrouter-denied", "gettok-denied")
]
ALLOWED_MEMBERS.update(SOCIAL_PNG_NAMES + ADOPTION_PNG_NAMES + BROKER_JOINT_JSON_NAMES + BROKER_JOINT_PNG_NAMES)
JSON_NAMES += BROKER_JOINT_JSON_NAMES
PNG_NAMES += SOCIAL_PNG_NAMES + ADOPTION_PNG_NAMES + BROKER_JOINT_PNG_NAMES
SOCIAL_CASES = [
    "github-explicit-new-owner-through-built-in-broker",
    "github-existing-bound-owner-retained-no-scm-grant",
    "gitlab-explicit-new-owner-through-built-in-broker",
    "gitlab-existing-bound-owner-retained-no-scm-grant",
    "google-explicit-new-owner-through-built-in-broker",
    "google-existing-bound-owner-retained-no-scm-grant",
]
CARRIED_NAMES = JSON_NAMES + PNG_NAMES
OPTIONAL_SUCCESS_MEMBERS = {
    "runtime/native/manifest.json", "runtime/native/browser-progress.json",
    "runtime/native/source-before.json", "runtime/native/source-after.json",
    "runtime/native/next-env.d.ts",
}
SHARD_COUNT = 8
CHUNK_CHARACTERS = 40000
SELECTED_RAW_LIMIT = 10485760
MAX_CARRIER_BYTES_PER_SHARD = 1900000
ARCHIVE_LIMIT = 75497472
SOURCE_FILE_LIMIT = 8192
EXPORTER_PATH = "scripts/identity-r0-e2e/export-actual-host-evidence.py"
PRODUCER_REVISION = "6727046d621e409317a2a488fbe29d32684840a3"
PRODUCER_TREE = "4710175c01aaac278f88660d367fbb7e71d3ce89"
PRODUCER_COUNT = 224
IDENTITY_CONTRACTS_VERSION = "0.1.0"
IDENTITY_CONTRACTS_INTEGRITY = "sha512-JGDFRrHW/DZCPQONogmpLXD3x/sw9vSCTFxRksBRUTIa6OA4kmBx6OK4hvIOoEwjyMlqH1LSd2qYtgomVMg3YA=="
GETTOK_REVISION = "3cf5b613627c5e5ee793dd2871d2bd559d656252"
GETTOK_TREE = "33da63ee83bb8194315d8ba2f0ead73bc28f0bff"
GETTOK_FILE_LIMIT = 12000
DEADLINE = time.monotonic() + 180
PHASE = "initialization"
class VerificationError(Exception):
    pass


def need(condition, code):
    if not condition:
        raise VerificationError(code)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def blob(data):
    return hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()


def parsed(data):
    if isinstance(data, bytes):
        data = data.decode("utf-8")
    def pairs(items):
        result = {}
        for key, value in items:
            need(key not in result, "json-duplicate-key")
            result[key] = value
        return result

    def reject_constant(_value):
        raise VerificationError("json-nonfinite-number")

    return json.loads(data, object_pairs_hook=pairs, parse_constant=reject_constant)


def timeout():
    remaining = DEADLINE - time.monotonic()
    need(remaining > 0, "network-deadline")
    return min(30, remaining)


def bounded_read(response, limit):
    need(type(limit) is int and 0 < limit <= 75497472, "response-bound")
    parts = []
    size = 0
    while True:
        timeout()
        part = response.read1(min(65536, limit + 1 - size))
        timeout()
        if not part:
            return b"".join(parts)
        size += len(part)
        need(size <= limit, "response-too-large")
        parts.append(part)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, url):
        return None


def secure_location(location):
    target = urllib.parse.urlsplit(location)
    need(target.scheme == "https" and target.hostname and not target.username
         and not target.password and not target.fragment and target.port in (None, 443),
         "storage-location")


class HttpsOnly(urllib.request.HTTPRedirectHandler):
    max_redirections = 3
    max_repeats = 1

    def redirect_request(self, request, response, code, message, headers, url):
        secure_location(url)
        timeout()
        return super().redirect_request(request, response, code, message, headers, url)


def api_request(suffix):
    need(re.fullmatch(r"actions/(?:runs/[1-9][0-9]*(?:/attempts/[1-9][0-9]*/jobs\?per_page=100)?|artifacts/[1-9][0-9]*(?:/zip)?)", suffix),
         "api-path")
    token = os.environ.get("GH_TOKEN", "")
    need(bool(token), "token-unavailable")
    return urllib.request.Request(
        "https://api.github.com/repos/" + REPOSITORY + "/" + suffix,
        headers={
            "Authorization": "Bearer " + token,
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "rr-actual-host-evidence-export",
        },
        method="GET",
    )


def api_json(suffix):
    opener = urllib.request.build_opener(NoRedirect())
    with opener.open(api_request(suffix), timeout=timeout()) as response:
        need(response.status == 200, "api-status")
        return parsed(bounded_read(response, 262144))


def download(artifact_id, expected_bytes):
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(api_request("actions/artifacts/" + str(artifact_id) + "/zip"),
                         timeout=timeout()) as response:
            need(response.status == 200, "archive-status")
            return bounded_read(response, expected_bytes)
    except urllib.error.HTTPError as error:
        need(error.code in {302, 303, 307}, "archive-redirect-status")
        location = error.headers.get("Location", "")
        error.close()
        secure_location(location)
        # A fresh, unauthenticated storage request cannot forward the API token.
        request = urllib.request.Request(
            location, headers={"User-Agent": "rr-actual-host-evidence-export"},
            method="GET",
        )
        storage = urllib.request.build_opener(HttpsOnly())
        with storage.open(request, timeout=timeout()) as response:
            need(response.status == 200, "storage-status")
            return bounded_read(response, expected_bytes)


def verify_zip(data, records, expected_bytes, expected_digest):
    global PHASE
    PHASE = "archive"
    need(len(data) == expected_bytes and digest(data) == expected_digest, "archive-digest")
    expected = {}
    for row in records:
        need(set(row) == {"path", "bytes", "sha256", "gitBlobSha"}, "record-keys")
        path = row["path"]
        need(isinstance(path, str) and path == PurePosixPath(path).as_posix()
             and not path.startswith("/") and ".." not in PurePosixPath(path).parts
             and "\\" not in path and "\0" not in path and path not in expected,
             "record-path")
        limit = 8388608
        need(type(row["bytes"]) is int and 0 <= row["bytes"] <= limit
             and re.fullmatch(r"[0-9a-f]{64}", row["sha256"])
             and re.fullmatch(r"[0-9a-f]{40}", row["gitBlobSha"]), "record-bound")
        expected[path] = row
    need(3 <= len(expected) <= len(ALLOWED_MEMBERS) and "manifest.json" in expected and set(expected) <= ALLOWED_MEMBERS and REQUIRED_MEMBERS <= set(expected), "record-count")
    need(sum(row["bytes"] for row in records) <= 71303168, "archive-expanded-bound")
    allowed_directories = set()
    for path in expected:
        allowed_directories.update(
            parent.as_posix() + "/" for parent in PurePosixPath(path).parents
            if parent.as_posix() != "."
        )
    result = {}
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        need(len(entries) <= len(expected) + len(allowed_directories), "zip-entry-count")
        seen = set()
        for entry in entries:
            path = entry.filename
            need(path not in seen and not (entry.flag_bits & 1), "zip-duplicate-or-encrypted")
            seen.add(path)
            need(entry.compress_type in {zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED},
                 "zip-compression")
            file_kind = stat.S_IFMT(entry.external_attr >> 16)
            if entry.is_dir():
                need(path in allowed_directories and entry.file_size == 0
                     and file_kind in {0, stat.S_IFDIR}, "zip-directory")
                continue
            need(path in expected and file_kind in {0, stat.S_IFREG}, "zip-file-type-or-path")
            row = expected[path]
            need(entry.file_size == row["bytes"], "zip-file-size")
            with archive.open(entry) as opened:
                value = opened.read(row["bytes"] + 1)
            need(len(value) == row["bytes"] and digest(value) == row["sha256"]
                 and blob(value) == row["gitBlobSha"], "zip-member-hash")
            result[path] = value
    need(set(result) == set(expected), "zip-closed-members")
    return result


def compact(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode()



def positive_integer(name):
    text = os.environ.get(name, "")
    need(re.fullmatch(r"[1-9][0-9]{0,18}", text), "environment-integer")
    return int(text)


def exact_sha(name, length):
    value = os.environ.get(name, "")
    need(re.fullmatch(r"[0-9a-f]{" + str(length) + r"}", value), "environment-digest")
    return value


def git_metadata(*arguments):
    # Only the checked-out, reviewed source's Git metadata is read. No artifact
    # member is written to disk, imported, extracted or used as executable code.
    result = subprocess.run(
        ["git", *arguments], capture_output=True, timeout=30, check=False,
    )
    need(result.returncode == 0 and not result.stderr
         and len(result.stdout) <= 8388608, "source-git-metadata")
    return result.stdout


def initialize():
    global REPOSITORY, ORIGIN_RUN, ORIGIN_ATTEMPT, ORIGIN_HEAD, ORIGIN_COMMIT
    global ORIGIN_BRANCH, ORIGIN_EVENT, ORIGIN_WORKFLOW, ORIGIN_JOB
    global ARTIFACT_ID, ARTIFACT_NAME, ARCHIVE_SHA256, ARCHIVE_BYTES
    global SOURCE_REVISION, SOURCE_TREE, SOURCE_COUNT, SOURCE_GIT_RECORDS
    global OWNER_OUTCOME, JOB_OUTCOME

    REPOSITORY = os.environ.get("GITHUB_REPOSITORY", "")
    workflows = {
        "777genius/review-router-ai": ".github/workflows/identity-r0-e2e.yml",
        "agent-teams-ai/identity": ".github/workflows/rr-r0-qualification.yml",
    }
    need(REPOSITORY in workflows, "repository-scope")
    ORIGIN_WORKFLOW = workflows[REPOSITORY]
    need(os.environ.get("GITHUB_WORKFLOW_REF", "").startswith(
        REPOSITORY + "/" + ORIGIN_WORKFLOW + "@"), "workflow-scope")
    ORIGIN_RUN = positive_integer("GITHUB_RUN_ID")
    ORIGIN_ATTEMPT = positive_integer("GITHUB_RUN_ATTEMPT")
    ORIGIN_HEAD = exact_sha("RR_EXPORT_RUN_HEAD", 40)
    ORIGIN_COMMIT = exact_sha("GITHUB_SHA", 40)
    ORIGIN_BRANCH = os.environ.get("RR_EXPORT_RUN_BRANCH", "")
    need(bool(ORIGIN_BRANCH) and len(ORIGIN_BRANCH) <= 256, "origin-branch")
    ORIGIN_EVENT = os.environ.get("GITHUB_EVENT_NAME", "")
    need(ORIGIN_EVENT in {"pull_request", "push", "workflow_call", "workflow_dispatch"}, "origin-event")
    OWNER_OUTCOME = os.environ.get("RR_EXPORT_OWNER_OUTCOME", "")
    need(OWNER_OUTCOME in {"success", "failure"}, "owner-outcome")
    JOB_OUTCOME = os.environ.get("RR_EXPORT_JOB_OUTCOME", "")
    need(JOB_OUTCOME in {"success", "failure"}, "job-outcome")
    ARTIFACT_ID = positive_integer("RR_EXPORT_ARTIFACT_ID")
    ARCHIVE_SHA256 = os.environ.get("RR_EXPORT_ARTIFACT_DIGEST", "").removeprefix("sha256:")
    need(re.fullmatch(r"[0-9a-f]{64}", ARCHIVE_SHA256), "artifact-output-digest")
    SOURCE_REVISION = exact_sha("RR_EXPORT_SOURCE_REVISION", 40)
    if ORIGIN_EVENT == "workflow_dispatch":
        need(REPOSITORY == "777genius/review-router-ai"
             and ORIGIN_BRANCH == "main" and os.environ.get("GITHUB_REF") == "refs/heads/main"
             and SOURCE_REVISION == ORIGIN_HEAD == ORIGIN_COMMIT, "manual-main-source-binding")
    ARTIFACT_NAME = "rr-identity-actual-host-" + SOURCE_REVISION + "-" + str(ORIGIN_ATTEMPT)
    ORIGIN_JOB = 0
    ARCHIVE_BYTES = 0

    need(git_metadata("rev-parse", "HEAD").decode().strip() == SOURCE_REVISION,
         "source-checkout-commit")
    SOURCE_TREE = git_metadata("rev-parse", "HEAD^{tree}").decode().strip()
    need(re.fullmatch(r"[0-9a-f]{40}", SOURCE_TREE), "source-checkout-tree")
    SOURCE_GIT_RECORDS = {}
    for entry in git_metadata("ls-tree", "-rz", "HEAD").decode("utf-8").split("\0"):
        if not entry:
            continue
        match = re.fullmatch(r"(100644|100755) blob ([0-9a-f]{40})\t(.+)", entry)
        need(match is not None and match[3] not in SOURCE_GIT_RECORDS, "source-git-entry")
        SOURCE_GIT_RECORDS[match[3]] = {"mode": match[1], "gitBlobSha": match[2]}
    SOURCE_COUNT = len(SOURCE_GIT_RECORDS)
    need(0 < SOURCE_COUNT <= SOURCE_FILE_LIMIT, "source-count-bound")
    need(EXPORTER_PATH in SOURCE_GIT_RECORDS
         and blob(Path(__file__).read_bytes()) == SOURCE_GIT_RECORDS[EXPORTER_PATH]["gitBlobSha"],
         "exporter-source-binding")


def verify_origin():
    global PHASE, ORIGIN_JOB, ARCHIVE_BYTES
    PHASE = "metadata"
    run = api_json("actions/runs/" + str(ORIGIN_RUN))
    need(run.get("id") == ORIGIN_RUN and run.get("run_attempt") == ORIGIN_ATTEMPT
         and run.get("head_sha") == ORIGIN_HEAD and run.get("head_branch") == ORIGIN_BRANCH
         and run.get("path") == ORIGIN_WORKFLOW and run.get("event") == ORIGIN_EVENT
         and run.get("repository", {}).get("full_name") == REPOSITORY,
         "current-run-binding")
    job_document = api_json("actions/runs/" + str(ORIGIN_RUN) + "/attempts/"
                            + str(ORIGIN_ATTEMPT) + "/jobs?per_page=100")
    jobs = job_document.get("jobs")
    need(isinstance(jobs, list) and type(job_document.get("total_count")) is int
         and 1 <= job_document["total_count"] == len(jobs) <= 32, "current-job-list")
    selected = [job for job in jobs if job.get("name") == "actual-host"]
    need(len(selected) == 1, "owner-job-name")
    job = selected[0]
    need(type(job.get("id")) is int and job["id"] > 0
         and job.get("run_id") == ORIGIN_RUN and job.get("run_attempt") == ORIGIN_ATTEMPT
         and job.get("head_sha") == ORIGIN_HEAD and job.get("status") == "completed"
         and job.get("conclusion") == JOB_OUTCOME, "owner-job-binding")
    ORIGIN_JOB = job["id"]
    steps = job.get("steps")
    need(isinstance(steps, list), "owner-job-steps")
    actual = [step for step in steps
              if step.get("name") == "Qualify the actual Web and worker with full source custody"]
    upload = [step for step in steps
              if step.get("name") == "Retain closed actual-host source, runtime, and cleanup evidence"]
    need(len(actual) == 1 and actual[0].get("conclusion") == OWNER_OUTCOME
         and len(upload) == 1 and upload[0].get("conclusion") == "success", "owner-outcome-and-upload")
    artifact = api_json("actions/artifacts/" + str(ARTIFACT_ID))
    need(artifact.get("id") == ARTIFACT_ID and artifact.get("name") == ARTIFACT_NAME
         and artifact.get("expired") is False
         and type(artifact.get("size_in_bytes")) is int
         and 0 < artifact["size_in_bytes"] <= ARCHIVE_LIMIT
         and artifact.get("digest") == "sha256:" + ARCHIVE_SHA256, "artifact-upload-binding")
    ARCHIVE_BYTES = artifact["size_in_bytes"]
    origin = artifact.get("workflow_run", {})
    need(origin.get("id") == ORIGIN_RUN and origin.get("head_sha") == ORIGIN_HEAD, "artifact-origin")


def archive_records(data):
    global PHASE
    PHASE = "manifest-bootstrap"
    need(len(data) == ARCHIVE_BYTES and digest(data) == ARCHIVE_SHA256, "archive-digest")
    directories = set()
    for path in ALLOWED_MEMBERS:
        directories.update(parent.as_posix() + "/" for parent in PurePosixPath(path).parents
                           if parent.as_posix() != ".")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        need(len(entries) <= len(ALLOWED_MEMBERS) + len(directories), "zip-entry-count")
        names = [entry.filename for entry in entries]
        need(len(names) == len(set(names)), "zip-duplicate")
        by_name = {entry.filename: entry for entry in entries}
        need("manifest.json" in by_name, "manifest-presence")
        def read_member(path, limit):
            need(path in by_name, "manifest-member-presence")
            entry = by_name[path]
            need(not entry.is_dir() and not (entry.flag_bits & 1)
                 and entry.compress_type in {zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED}
                 and stat.S_IFMT(entry.external_attr >> 16) in {0, stat.S_IFREG}
                 and 0 <= entry.file_size <= limit, "manifest-member-bound")
            with archive.open(entry) as opened:
                value = opened.read(entry.file_size + 1)
            need(len(value) == entry.file_size, "manifest-member-size")
            return value
        value = read_member("manifest.json", 65536)
        need(bool(value), "manifest-empty")
        manifest = parsed(value)
        need(isinstance(manifest, dict)
             and set(manifest) == {"schemaVersion", "kind", "files", "complete"}
             and manifest.get("schemaVersion") == 1
             and manifest.get("kind") == "actual-host-native-CI-closed-output"
             and type(manifest.get("complete")) is bool, "manifest-binding")
        rows = manifest.get("files")
        need(isinstance(rows, list) and 2 <= len(rows) <= len(ALLOWED_MEMBERS) - 1
             and all(isinstance(row, dict) and set(row) == {"path", "bytes", "sha256"}
                     for row in rows), "manifest-records")
        need(all(isinstance(row["path"], str) for row in rows)
             and len({row["path"] for row in rows}) == len(rows)
             and {row["path"] for row in rows} <= ALLOWED_MEMBERS - {"manifest.json"}
             and REQUIRED_MEMBERS - {"manifest.json"} <= {row["path"] for row in rows},
             "manifest-output-set")
        need(all(type(row["bytes"]) is int and 0 <= row["bytes"] <= 8388608
                 and isinstance(row["sha256"], str) and re.fullmatch(r"[0-9a-f]{64}", row["sha256"])
                 for row in rows), "manifest-record-bound")
        need(sum(row["bytes"] for row in rows) + len(value) <= 71303168, "archive-expanded-bound")
        records = [{"path": "manifest.json", "bytes": len(value),
                    "sha256": digest(value), "gitBlobSha": blob(value)}]
        for row in rows:
            member = read_member(row["path"], 8388608)
            need(len(member) == row["bytes"] and digest(member) == row["sha256"],
                 "manifest-member-hash")
            records.append({**row, "gitBlobSha": blob(member)})
    need(manifest["complete"] == (OWNER_OUTCOME == "success"), "owner-manifest-outcome")
    if manifest["complete"]:
        scope = os.environ.get("RR_EXPORT_ACTUAL_HOST_SCOPE", "identity")
        need(scope == "identity", "actual-host-scope")
        present = {row["path"] for row in records}
        need(ALLOWED_MEMBERS - OPTIONAL_SUCCESS_MEMBERS <= present,
             "successful-output-presence")
    return manifest, records


def validate_record(path, row):
    need(isinstance(path, str) and path and not path.startswith("/")
         and "\\" not in path and "\0" not in path
         and all(part not in {"", ".", "..", ".git"} for part in path.split("/")), "source-path")
    need(isinstance(row, dict) and set(row) == {"path", "mode", "bytes", "gitBlobSha", "sha256"}
         and row["path"] == path and row["mode"] in {"100644", "100755"}
         and type(row["bytes"]) is int and row["bytes"] >= 0
         and isinstance(row["gitBlobSha"], str) and re.fullmatch(r"[0-9a-f]{40}", row["gitBlobSha"])
         and isinstance(row["sha256"], str) and re.fullmatch(r"[0-9a-f]{64}", row["sha256"]),
         "source-record")


def source_tree(records, expected_count):
    need(isinstance(records, dict) and len(records) == expected_count, "source-count")
    nested = {}
    for path, record in records.items():
        validate_record(path, record)
        parts = path.split("/")
        node = nested
        for part in parts[:-1]:
            node = node.setdefault(part, {})
            need(isinstance(node, dict) and "gitBlobSha" not in node, "source-path-collision")
        need(parts[-1] not in node, "source-path-collision")
        node[parts[-1]] = record
    def seal(node):
        entries = []
        for name, value in node.items():
            leaf = "gitBlobSha" in value
            mode = value["mode"] if leaf else "40000"
            sha = value["gitBlobSha"] if leaf else seal(value)
            entries.append(((name + ("" if leaf else "/")).encode(), mode, name, sha))
        data = b"".join(mode.encode() + b" " + name.encode() + b"\0" + bytes.fromhex(sha)
                        for _, mode, name, sha in sorted(entries))
        return hashlib.sha1(b"tree " + str(len(data)).encode() + b"\0" + data).hexdigest()
    return seal(nested)


def snapshot_summary(value, revision, count, expected_tree=None):
    need(isinstance(value, dict) and value.get("commit") == revision
         and isinstance(value.get("tree"), str) and re.fullmatch(r"[0-9a-f]{40}", value["tree"]),
         "snapshot-binding")
    rows = value.get("files")
    need(isinstance(rows, list) and len(rows) == count
         and all(isinstance(row, dict) and isinstance(row.get("path"), str) for row in rows),
         "snapshot-records")
    records = {row["path"]: row for row in rows}
    need(len(records) == count and source_tree(records, count) == value["tree"], "snapshot-tree")
    if expected_tree is not None:
        need(value["tree"] == expected_tree, "snapshot-expected-tree")
    return records


def validate_diagnostics(files, manifest):
    global PHASE
    PHASE = "diagnostic-binding"
    result = parsed(files["native-results.json"])
    need(isinstance(result, dict) and result.get("schemaVersion") == 1
         and result.get("qualification") == ("passed" if OWNER_OUTCOME == "success" else "failed")
         and result.get("run") == {"repository": REPOSITORY, "commit": ORIGIN_COMMIT,
                                   "runId": str(ORIGIN_RUN), "attempt": str(ORIGIN_ATTEMPT)},
         "result-binding")
    need(result.get("sourceCommit") in {None, SOURCE_REVISION}
         and result.get("identityCommit") in {None, PRODUCER_REVISION}, "result-source-binding")
    need(type(result.get("fullSourceCustody")) is bool
         and type(result.get("databaseDisposal")) is bool, "result-custody-booleans")
    if REPOSITORY == "777genius/review-router-ai" and OWNER_OUTCOME == "success":
        registry_package = result.get("identityContractsResolution")
        need(registry_package == {
            "source": "npm-registry-published-archive",
            "version": IDENTITY_CONTRACTS_VERSION,
            "integrity": IDENTITY_CONTRACTS_INTEGRITY,
        }, "identity-registry-integrity-binding")
        worker = result.get("workerComposition")
        need(isinstance(worker, dict)
             and worker.get("path") == "apps/worker/dist/worker-identity-production.js"
             and type(worker.get("bytes")) is int and worker["bytes"] > 0
             and isinstance(worker.get("sha256"), str)
             and re.fullmatch(r"[a-f0-9]{64}", worker["sha256"]) is not None,
             "compiled-worker-composition-evidence")
    scope = os.environ.get("RR_EXPORT_ACTUAL_HOST_SCOPE", "identity")
    need(scope == "identity"
         and result.get("actualHostScope") == scope, "actual-host-scope-binding")
    need("gitlabProductPostgres" in result, "gitlab-postgres-result-field")
    gitlab_postgres = result.get("gitlabProductPostgres")
    need(gitlab_postgres is None, "deferred-gitlab-postgres-not-run")
    failure = result.get("failure")
    if OWNER_OUTCOME == "success":
        need(failure is None and result["fullSourceCustody"] and result["databaseDisposal"]
             and result.get("sourceCommit") == SOURCE_REVISION
             and result.get("identityCommit") == PRODUCER_REVISION,
             "successful-owner-state")
        actual = result.get("actualHost")
        case_count = 30
        need(isinstance(actual, dict) and actual.get("actualHost") == "passed"
             and actual.get("actualHostScope") == scope
             and isinstance(actual.get("requiredCases"), list)
             and len(actual["requiredCases"]) == case_count
             and actual["requiredCases"] == actual.get("completedCases") == result.get("requiredCases")
             and actual.get("gitlabProductOAuthQualified") is False,
             "successful-scoped-actual-host")
        social = actual.get("socialBrokers")
        need(isinstance(social, dict)
             and social.get("requiredCases") == social.get("completedCases") == SOCIAL_CASES
             and social.get("nativeKeycloakBrokers") is True
             and social.get("externalProviderAcceptance") is False,
             "successful-native-social-brokers")
        witnesses = social.get("providerWitnesses")
        need(isinstance(witnesses, dict) and set(witnesses) == {"github", "gitlab", "google"}, "social-witnesses")
        for alias in ("github", "gitlab", "google"):
            witness = witnesses[alias]
            need(isinstance(witness, dict)
                 and witness.get("authorizations") == witness.get("tokens") == witness.get("profiles") == 2
                 and (alias != "github" or witness.get("emails") == 2), "social-native-provider-counts")
            if alias == "google":
                need(witness.get("emails") == 0 and type(witness.get("jwks")) is int
                     and witness["jwks"] >= 1, "social-google-jwks-count")
    else:
        need(failure is None or (isinstance(failure, dict) and set(failure) == {"stage", "errorClass"}
             and isinstance(failure["stage"], str) and re.fullmatch(r"[a-z0-9-]{1,80}", failure["stage"])
             and failure["errorClass"] in {"AssertionError", "Error"}), "failure-shape")
    census = parsed(files["database-census.json"])
    need(isinstance(census, dict) and set(census) == {"passed", "observations"}
         and type(census["passed"]) is bool and census["passed"] == result["databaseDisposal"]
         and isinstance(census["observations"], list) and len(census["observations"]) <= 128,
         "database-census")
    # Failed runtime/PG phases are data. Their nonzero exits and incomplete flags are retained.
    phase_summary = {"retained": False}
    phase_names = set()
    if "native-phases.json" in files:
        phase_document = parsed(files["native-phases.json"])
        need(isinstance(phase_document, dict) and set(phase_document) == {"phases"}, "phase-document")
        phases = phase_document["phases"]
        need(isinstance(phases, list) and 1 <= len(phases) <= 256, "phase-list")
        phase_names = {phase["name"] for phase in phases
                       if isinstance(phase, dict) and isinstance(phase.get("name"), str)}
        required = {"name", "exitCode", "signalCode", "durationMs", "logBytes", "captureComplete",
                    "logSha256", "unexpectedDescendants", "timedOut", "overflow", "forcedKill", "groupDrained"}
        for phase in phases:
            need(isinstance(phase, dict) and required <= set(phase) <= required | {"log"}, "phase-keys")
            need(isinstance(phase["name"], str) and re.fullmatch(r"[a-z0-9-]{1,80}", phase["name"])
                 and (phase["exitCode"] is None or type(phase["exitCode"]) is int)
                 and (phase["signalCode"] is None or isinstance(phase["signalCode"], str))
                 and type(phase["durationMs"]) is int and 0 <= phase["durationMs"] <= 9999999
                 and type(phase["logBytes"]) is int and 0 <= phase["logBytes"] <= 999999999
                 and isinstance(phase["logSha256"], str) and re.fullmatch(r"[a-f0-9]{64}", phase["logSha256"]),
                 "phase-scalars")
            need(all(type(phase[key]) is bool for key in
                     ("captureComplete", "unexpectedDescendants", "timedOut", "overflow", "forcedKill", "groupDrained")),
                 "phase-booleans")
            if phase["name"] in {"ordinary-lifecycle-postgres", "gitlab-product-consent-postgres", "actual-web-and-worker", "joint-real-consumer-browser", "joint-github-real-consumer-browser", "joint-google-real-consumer-browser"}:
                need("log" not in phase, "private-runtime-log-exclusion")
            if "log" in phase:
                need(isinstance(phase["log"], str) and len(phase["log"].encode()) <= 786432, "public-log-bound")
                if phase["captureComplete"]:
                    value = phase["log"].encode()
                    need(len(value) == phase["logBytes"] and len(value) <= 262144
                         and digest(value) == phase["logSha256"], "complete-public-log-hash")
        phase_summary = {"retained": True, "count": len(phases),
                         "nonzeroOrIncomplete": [phase["name"] for phase in phases
                             if phase["exitCode"] != 0 or not phase["captureComplete"]
                             or phase["timedOut"] or phase["overflow"] or phase["forcedKill"]
                             or not phase["groupDrained"] or phase["unexpectedDescendants"]]}
    need("gitlab-product-consent-postgres" not in phase_names,
         "deferred-gitlab-postgres-phase-not-run")
    source = {"ownerFullSourceCustody": result["fullSourceCustody"],
              "beforeRetained": "source-before.json" in files, "afterRetained": "source-after.json" in files}
    before_records = None
    for path, label in (("source-before.json", "before"), ("source-after.json", "after")):
        if path not in files:
            continue
        value = parsed(files[path])
        need(isinstance(value, dict) and set(value) == {"consumer", "producer"}, "source-snapshot-shape")
        records = snapshot_summary(value["consumer"], SOURCE_REVISION, SOURCE_COUNT,
                                   SOURCE_TREE if label == "before" else None)
        producer = snapshot_summary(value["producer"], PRODUCER_REVISION, PRODUCER_COUNT, PRODUCER_TREE)
        source[label] = {"consumerCommit": SOURCE_REVISION, "consumerTree": value["consumer"]["tree"],
                         "consumerCount": len(records), "producerCommit": PRODUCER_REVISION,
                         "producerTree": PRODUCER_TREE, "producerCount": len(producer)}
        if label == "before":
            need(set(records) == set(SOURCE_GIT_RECORDS)
                 and all({key: row[key] for key in ("mode", "gitBlobSha")}
                         == SOURCE_GIT_RECORDS[name] for name, row in records.items()),
                 "source-before-full-git-census")
            before_records = records
        elif before_records is not None:
            need(set(records) == set(before_records), "source-after-path-set")
            changes = [{"path": name, "before": before_records[name], "after": records[name]}
                       for name in sorted(records) if records[name] != before_records[name]]
            if OWNER_OUTCOME == "success":
                need(all(row["before"]["mode"] == row["after"]["mode"] for row in changes),
                     "successful-source-after-modes")
            source["changedCount"] = len(changes)
            source["changesSha256"] = digest(compact(changes))
            source["firstChangedPaths"] = [row["path"] for row in changes[:12]]
    joint_source = {"beforeRetained": "joint-gettok-source-before.json" in files,
                    "afterRetained": "joint-gettok-source-after.json" in files}
    joint_before = None
    for path, label in (("joint-gettok-source-before.json", "before"),
                        ("joint-gettok-source-after.json", "after")):
        if path not in files:
            continue
        value = parsed(files[path])
        need(isinstance(value, dict) and isinstance(value.get("files"), list)
             and 0 < len(value["files"]) <= GETTOK_FILE_LIMIT, "joint-source-count-bound")
        rows = snapshot_summary(value, GETTOK_REVISION, len(value["files"]), GETTOK_TREE)
        joint_source[label] = {"commit": GETTOK_REVISION, "tree": GETTOK_TREE, "count": len(rows)}
        if label == "before":
            joint_before = rows
        elif joint_before is not None:
            need(rows == joint_before, "joint-full-source-unchanged")
    if "joint-qualification.json" in files:
        joint = parsed(files["joint-qualification.json"])
        need(isinstance(joint, dict) and joint.get("gettokCommit") == GETTOK_REVISION
             and joint.get("qualification") in {"passed", "failed"}, "joint-result-binding")
        if OWNER_OUTCOME == "success":
            need(joint["qualification"] == "passed"
                 and joint.get("actualHostScope") == scope
                 and joint.get("priorActualHostCases") == case_count
                 and joint.get("fullGetTokSourceCustody") is True
                 and joint.get("gettokOwnedDatabaseDisposed") is True, "successful-joint-custody")
            for key, mode in (("runtime", "native"), ("githubRuntime", "github"), ("googleRuntime", "google")):
                runtime = joint.get(key)
                need(isinstance(runtime, dict) and runtime.get("jointQualification") == "passed"
                     and runtime.get("providerMode") == mode
                     and runtime.get("gettokCommit") == GETTOK_REVISION
                     and runtime.get("identityCommit") == PRODUCER_REVISION
                     and isinstance(runtime.get("requiredCases"), list)
                     and len(runtime["requiredCases"]) == 6
                     and runtime["requiredCases"] == runtime.get("completedCases")
                     and runtime.get("failure") is None, "joint-provider-qualified")
                if mode == "github":
                    need(runtime["requiredCases"][0] == "one-github-authentication-two-real-applications"
                         and runtime.get("socialBrokerWitnesses") == {"github": {
                             "authorizations": 1, "tokens": 1, "profiles": 1, "emails": 1,
                         }}, "joint-github-native-witness")
                if mode == "google":
                    witnesses = runtime.get("socialBrokerWitnesses")
                    need(runtime["requiredCases"][0] == "one-google-authentication-two-real-applications"
                         and isinstance(witnesses, dict) and set(witnesses) == {"google"},
                         "joint-google-native-witness")
                    witness = witnesses["google"]
                    need(isinstance(witness, dict)
                         and set(witness) == {"authorizations", "tokens", "profiles", "emails", "jwks"}
                         and witness["authorizations"] == witness["tokens"] == witness["profiles"] == 1
                         and witness["emails"] == 0 and type(witness["jwks"]) is int
                         and witness["jwks"] >= 1, "joint-google-native-counts")
            for mode in ("github", "google"):
                browser = parsed(files["joint-" + mode + "/browser-result.json"])
                need(isinstance(browser, dict) and browser.get("jointBrowser") == "passed"
                     and browser.get("providerMode") == mode
                     and browser.get("credentialEntries") == 0
                     and browser.get("brokerAuthentications") == browser.get("brokerCallbacks") == 1
                     and browser.get("failure") is None, "joint-" + mode + "-browser-witness")
    if OWNER_OUTCOME == "success":
        need(phase_summary["retained"] and not phase_summary["nonzeroOrIncomplete"]
             and "before" in source and "after" in source
             and "before" in joint_source and "after" in joint_source,
             "successful-capture-and-source")
    for path in JSON_NAMES:
        if path in files and path.endswith(".json"):
            need(isinstance(parsed(files[path]), (dict, list)), "selected-json-shape")
    return {"owningQualification": result["qualification"], "owningFailure": failure,
            "actualHostScope": scope,
            "databaseDisposal": result["databaseDisposal"], "phases": phase_summary,
            "source": source, "jointSource": joint_source, "manifestComplete": manifest["complete"]}



def verify_png(path, value):
    need(path in PNG_NAMES and 32 <= len(value) <= 8388608
         and value[:8] == b"\x89PNG\r\n\x1a\n", "png-signature")
    offset = 8
    chunks = 0
    dimensions = None
    image_data = False
    ended = False
    while offset < len(value):
        need(chunks < 4096 and offset + 12 <= len(value), "png-chunk-bound")
        length = struct.unpack(">I", value[offset:offset + 4])[0]
        kind = value[offset + 4:offset + 8]
        end = offset + 12 + length
        need(end <= len(value) and re.fullmatch(b"[A-Za-z]{4}", kind), "png-chunk-shape")
        expected_crc = struct.unpack(">I", value[end - 4:end])[0]
        need((zlib.crc32(value[offset + 4:end - 4]) & 0xffffffff) == expected_crc, "png-chunk-crc")
        if chunks == 0:
            need(kind == b"IHDR" and length == 13, "png-ihdr")
            width, height, depth, color, compression, filtering, interlace = struct.unpack(
                ">IIBBBBB", value[offset + 8:offset + 21])
            expected_width = 1440
            if path.startswith("runtime/native/screens/") or path.startswith("runtime/screens/social-signin-"):
                match = re.search(r"-(390|900|1440)-(light|dark)\.png$", path)
                need(match is not None, "png-matrix-name")
                expected_width = int(match[1])
            need(width == expected_width and 0 < height <= 32768
                 and color in {0, 2, 3, 4, 6}
                 and depth in {0: {1, 2, 4, 8, 16}, 2: {8, 16}, 3: {1, 2, 4, 8},
                               4: {8, 16}, 6: {8, 16}}[color]
                 and compression == 0 and filtering == 0 and interlace in {0, 1},
                 "png-dimensions-and-format")
            dimensions = {"width": width, "height": height}
        else:
            need(kind != b"IHDR", "png-duplicate-ihdr")
        if kind == b"IDAT":
            image_data = True
        if kind == b"IEND":
            need(length == 0 and end == len(value) and image_data, "png-iend")
            ended = True
        offset = end
        chunks += 1
    need(ended and dimensions is not None, "png-completeness")
    return dimensions



def emit_shard(files, records, summary, shard):
    global PHASE
    PHASE = "carrier-plan"
    selected = []
    for name in CARRIED_NAMES:
        if name not in files:
            continue
        value = files[name]
        row = {"path": name, "bytes": len(value), "sha256": digest(value),
               "gitBlobSha": blob(value), "encoding": "base64",
               "mediaType": "image/png" if name in PNG_NAMES else "application/json"}
        if name in PNG_NAMES:
            row.update(verify_png(name, value))
        else:
            # Parsing JSON also rejects duplicate keys, non-finite numbers and
            # invalid UTF-8. Raw bytes remain the source of the carried hashes.
            need(isinstance(parsed(value.decode("utf-8")), (dict, list)), "public-json-utf8")
        selected.append(row)
    need(sum(row["bytes"] for row in selected) <= SELECTED_RAW_LIMIT, "selected-raw-bound")
    shards = [[] for _ in range(SHARD_COUNT)]
    sequence = 0
    for row in selected:
        encoded = base64.b64encode(files[row["path"]]).decode("ascii")
        chunks = [encoded[i:i + CHUNK_CHARACTERS] for i in range(0, len(encoded), CHUNK_CHARACTERS)] or [""]
        for index, chunk in enumerate(chunks):
            target = sequence % SHARD_COUNT
            line = "RR_HOST_EVIDENCE_CHUNK=" + json.dumps({
                "artifactId": ARTIFACT_ID, "shard": target, "sequence": sequence, "path": row["path"],
                "index": index, "count": len(chunks), "encoding": "base64", "data": chunk,
            }, separators=(",", ":"))
            need(line.isascii() and len(line) <= 42000, "carrier-line-bound")
            shards[target].append(line)
            sequence += 1
    header = {
        "schema": "rr-actual-host-public-evidence/v1",
        "artifactId": ARTIFACT_ID, "artifactName": ARTIFACT_NAME,
        "archiveBytes": ARCHIVE_BYTES, "archiveSha256": ARCHIVE_SHA256,
        "repository": REPOSITORY, "originRunId": ORIGIN_RUN, "originRunAttempt": ORIGIN_ATTEMPT,
        "originJobId": ORIGIN_JOB, "originRunHead": ORIGIN_HEAD, "originWorkflowCommit": ORIGIN_COMMIT,
        "originJobOutcome": JOB_OUTCOME, "originActualOutcome": OWNER_OUTCOME,
        "sourceRevision": SOURCE_REVISION, "sourceTree": SOURCE_TREE,
        "exporterBlobSha": SOURCE_GIT_RECORDS[EXPORTER_PATH]["gitBlobSha"],
        "sourceBlobCount": SOURCE_COUNT, "fileCount": len(files), "outputCount": len(files) - 1,
        "diagnosticSummary": summary,
        "manifestSha256": digest(files["manifest.json"]), "records": sorted(records, key=lambda row: row["path"]),
        "selected": selected, "selectedRawBytes": sum(row["bytes"] for row in selected),
        "shards": SHARD_COUNT, "chunkCharacters": CHUNK_CHARACTERS, "totalChunks": sequence,
        "chunkCounts": [len(items) for items in shards],
        "chunkLogBytes": [sum(len(line) + 1 for line in items) for items in shards],
        "qualification": "existing-artifact-custody-only", "runtimeExecuted": False,
        "manualVisualReview": "required-not-performed-by-exporter",
        "notCarriedMembers": sorted(set(files) - set(CARRIED_NAMES)),
        "absentAllowedMembers": sorted(ALLOWED_MEMBERS - set(files)),
        "absentSelectedMembers": [name for name in CARRIED_NAMES if name not in files],
    }
    header_line = "RR_HOST_EVIDENCE_HEADER=" + json.dumps(header, separators=(",", ":"))
    need(header_line.isascii() and len(header_line) <= 32768, "carrier-header-bound")
    footer = {"schema": header["schema"], "artifactId": ARTIFACT_ID, "shard": shard,
              "shards": SHARD_COUNT, "manifestSha256": header["manifestSha256"],
              "headerSha256": digest(header_line.encode()), "chunks": len(shards[shard]),
              "chunkLogBytes": header["chunkLogBytes"][shard], "status": "complete"}
    footer_line = "RR_HOST_EVIDENCE_END=" + json.dumps(footer, separators=(",", ":"))
    need(all(size + len(header_line) + len(footer_line) + 256 <= MAX_CARRIER_BYTES_PER_SHARD
             for size in header["chunkLogBytes"]), "carrier-total-bound")
    token = secrets.token_hex(16)
    need(token not in header_line and token not in footer_line
         and all(token not in line for line in shards[shard]), "command-token")
    PHASE = "carrier-output"
    print("::stop-commands::" + token, flush=True)
    print(header_line, flush=True)
    for line in shards[shard]:
        print(line, flush=True)
    print(footer_line, flush=True)
    print("::" + token + "::", flush=True)


try:
    initialize()
    shard_text = os.environ.get("RR_EXPORT_SHARD", "")
    need(shard_text in {str(value) for value in range(SHARD_COUNT)}, "export-shard")
    verify_origin()
    PHASE = "download"
    archive = download(ARTIFACT_ID, ARCHIVE_BYTES)
    manifest, records = archive_records(archive)
    files = verify_zip(archive, records, ARCHIVE_BYTES, ARCHIVE_SHA256)
    summary = validate_diagnostics(files, manifest)
    emit_shard(files, records, summary, int(shard_text))
except Exception as error:
    failure = {"schema": "rr-actual-host-public-evidence/v1",
               "status": "failed", "phase": PHASE,
               "failureCode": str(error) if isinstance(error, VerificationError) else "verification-exception"}
    if isinstance(error, urllib.error.HTTPError) and 100 <= error.code <= 599:
        failure["httpStatus"] = error.code
    print("RR_HOST_EVIDENCE_FAILURE=" + json.dumps(failure, separators=(",", ":")), flush=True)
    raise SystemExit(1) from None
