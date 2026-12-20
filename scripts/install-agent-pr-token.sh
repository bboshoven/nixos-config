#!/usr/bin/env bash
# Run interactively as boy on the desktop. No token is stored on the desktop.
set +x
set -euo pipefail

IFS= read -r -s -p 'Paste the PR-only GitHub token (hidden): ' github_pr_token < /dev/tty
printf '\n' >&2
trap 'unset github_pr_token' EXIT
if [[ ! $github_pr_token =~ ^github_pat_[A-Za-z0-9_]+$ ]]; then
  printf 'Expected a fine-grained personal access token.\n' >&2
  exit 1
fi

printf '%s\n' "$github_pr_token" | ssh -F /dev/null \
  -i /home/boy/.ssh/id_ed25519 -o BatchMode=yes -o IdentitiesOnly=yes \
  -o 'ProxyCommand=ssh -F /dev/null -i /home/boy/.ssh/id_ed25519 -o BatchMode=yes -o IdentitiesOnly=yes -W %h:%p boy@10.4.0.100' \
  agent@192.168.83.2 '
    set -eu
    umask 077
    directory=/home/agent/.config/nixos-agent
    install -d -m 0700 "$directory"
    temporary=$(mktemp "$directory/github-pr-token.XXXXXXXX")
    trap '\''rm -f "$temporary"'\'' EXIT
    cat > "$temporary"
    chmod 0600 "$temporary"
    mv -T "$temporary" "$directory/github-pr-token"
  '
unset github_pr_token
printf 'PR token installed in the sandbox, mode 0600.\n'
