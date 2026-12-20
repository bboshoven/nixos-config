"""Open review PRs with a separate, PR-only fine-grained GitHub token."""

import argparse
import http.client
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
from urllib.parse import urlencode


REPOSITORY = "bboshoven/nixos-config"
TOKEN_FILE = Path.home() / ".config/nixos-agent/github-pr-token"


def load_token():
    with os.fdopen(os.open(TOKEN_FILE, os.O_RDONLY | os.O_NOFOLLOW)) as stream:
        info = os.fstat(stream.fileno())
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                or stat.S_IMODE(info.st_mode) != 0o600):
            raise ValueError("Token must be a regular file owned by you, mode 0600")
        token = stream.read(1024).strip()
    if not re.fullmatch(r"github_pat_[A-Za-z0-9_]+", token):
        raise ValueError("Expected a fine-grained personal access token")
    return token


def api(token, method, suffix, data=None):
    # Fixed HTTPS host; redirects are not followed. Never print the token.
    connection = http.client.HTTPSConnection("api.github.com", timeout=30)
    try:
        connection.request(method, f"/repos/{REPOSITORY}/{suffix}",
                           body=None if data is None else json.dumps(data),
                           headers={
                               "Authorization": f"Bearer {token}",
                               "Accept": "application/vnd.github+json",
                               "Content-Type": "application/json",
                               "User-Agent": "nixos-agent-pr",
                           })
        response = connection.getresponse()
        payload = json.loads(response.read())
        if response.status not in (200, 201):
            raise ValueError(f"GitHub HTTP {response.status}: "
                             f"{payload.get('message', 'request failed')}")
        return payload
    finally:
        connection.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("check", help="Check token authentication (no mutations)")
    create = commands.add_parser("create", help="Open a PR to main; reuse an open PR")
    create.add_argument("--head", help="Pushed codex/* branch; defaults to current branch")
    create.add_argument("--title", required=True)
    create.add_argument("--body-file", type=Path, required=True)
    create.add_argument("--draft", action="store_true")
    args = parser.parse_args()
    token = load_token()
    if args.command == "check":
        api(token, "GET", "pulls?state=open&per_page=1")
        print("Token accepted. Opening a PR verifies Pull requests write access.")
        return

    head = args.head or subprocess.check_output(
        ["git", "symbolic-ref", "--short", "HEAD"], text=True).strip()
    if not head.startswith("codex/"):
        raise ValueError("Only codex/* source branches are supported")
    subprocess.run(["git", "check-ref-format", f"refs/heads/{head}"], check=True)
    if not args.title.strip():
        raise ValueError("PR title must not be empty")
    body = args.body_file.read_text()
    query = urlencode({"head": f"bboshoven:{head}", "base": "main", "state": "open"})
    existing = api(token, "GET", f"pulls?{query}")
    if existing:
        print(existing[0]["html_url"])
        return
    result = api(token, "POST", "pulls", {
        "head": head, "base": "main", "title": args.title,
        "body": body, "draft": args.draft,
    })
    print(result["html_url"])


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError,
            http.client.HTTPException) as error:
        print(f"nixos-agent-pr: {error}", file=sys.stderr)
        sys.exit(1)
