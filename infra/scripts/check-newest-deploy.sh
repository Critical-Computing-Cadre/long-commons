#!/usr/bin/env bash
# Stops a production deploy that a newer one has overtaken. Copied from Truman 3's. Run by
# .github/workflows/deploy.yml once a person has approved the run.
#
#   bash infra/scripts/check-newest-deploy.sh <commit being deployed> <newest commit on main>
#
# Each merge waits for its own approval. Approving an older one after a newer one has gone out
# would put production back, so an older run stops here.
#
# A merge that only changes docs starts no deploy: the workflow ignores docs/** and the *.md files
# at the top of the repository. It still moves main on. So this asks whether anything that deploys
# has changed since this commit, not whether main has moved. Keep the two patterns below the same
# as the workflow's paths-ignore.
set -euo pipefail

this="$1"
newest="$2"

stop() {
  echo "::error title=A newer merge is waiting::$1 Approve the newest run instead, and reject this one."
  exit 1
}

cd "$(git rev-parse --show-toplevel)"

if [ "$(git rev-parse "$this")" = "$(git rev-parse "$newest")" ]; then
  echo "This is the newest commit on main."
  exit 0
fi

if ! git merge-base --is-ancestor "$this" "$newest"; then
  stop "This commit isn't part of main any more."
fi

# In a glob pathspec, as in the workflow's patterns, * stops at a slash: *.md is the top folder's.
if git diff --quiet "$this" "$newest" -- . ':(exclude,glob)docs/**' ':(exclude,glob)*.md'; then
  echo "main has moved on from this commit, but only in docs, which don't deploy. Going ahead."
  exit 0
fi

stop "main has moved on from this commit."
