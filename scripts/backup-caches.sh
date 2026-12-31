#!/usr/bin/env bash
#
# Back up the pipeline caches that cannot be regenerated
#
# scripts/output/ is gitignored, and much of it can't be rebuilt from source:
# paid LLM extraction results, oral-history transcripts, LexisNexis full text
# from PDF exports, the rescued rmbl.org pages, runbooks and review CSVs.
# scripts/data/private/ holds the REU rosters and lists (student PII). Neither
# is covered by the nightly database dump or by backup-pdfs.sh.
#
# Incremental `aws s3 sync` into the private backup bucket, server-side
# encrypted. Never uses --delete: a file removed locally stays in the backup.
#
# Excluded: pdf-staging/ (backup-pdfs.sh covers it), backups/ (local database
# dumps; production has its own nightly dump), *.log.
#
# Required:
#   BACKUP_BUCKET    default rmbl-hub-backups (private; same bucket as the DB dumps)
#   AWS credentials  AWS_PROFILE=rmbl-backup locally
#
# Usage:
#   AWS_PROFILE=rmbl-backup bash scripts/backup-caches.sh            # upload
#   AWS_PROFILE=rmbl-backup bash scripts/backup-caches.sh --dryrun   # list what would upload

set -euo pipefail

BACKUP_BUCKET="${BACKUP_BUCKET:-rmbl-hub-backups}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
DRYRUN=""
if [ "${1:-}" = "--dryrun" ] || [ "${1:-}" = "--dry-run" ]; then DRYRUN="--dryrun"; fi

QUIET="--only-show-errors"; [ -n "$DRYRUN" ] && QUIET=""
command -v aws >/dev/null || { echo "ERROR: aws CLI not found" >&2; exit 1; }

echo "Cache backup → s3://$BACKUP_BUCKET/caches/ ${DRYRUN:+(dry run)}"

aws s3 sync "$SCRIPT_DIR/output/" "s3://$BACKUP_BUCKET/caches/scripts-output/" \
  --exclude "pdf-staging/*" --exclude "backups/*" --exclude "*.log" --exclude "*.DS_Store" \
  --sse AES256 $QUIET $DRYRUN

aws s3 sync "$SCRIPT_DIR/data/private/" "s3://$BACKUP_BUCKET/caches/data-private/" --exclude "*.DS_Store" \
  --sse AES256 $QUIET $DRYRUN

if [ -z "$DRYRUN" ]; then
  echo "Done. Objects now under caches/:"
  aws s3 ls "s3://$BACKUP_BUCKET/caches/" --recursive --summarize | tail -2
fi
