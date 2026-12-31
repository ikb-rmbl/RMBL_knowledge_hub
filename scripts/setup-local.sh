#!/bin/bash
#
# Local Development Setup for RMBL Knowledge Hub
#
# Prerequisites:
#   - fnm (Node version manager): brew install fnm
#   - PostgreSQL 17: brew install postgresql@17
#   - pgvector: brew install pgvector
#   - poppler (PDF text extraction): brew install poppler
#   - tesseract (OCR): brew install tesseract
#
# Usage:
#   chmod +x scripts/setup-local.sh
#   ./scripts/setup-local.sh
#

set -e

echo "RMBL Knowledge Hub — Local Setup"
echo "================================="
echo ""

# Check prerequisites
echo "Checking prerequisites..."

check_command() {
  if command -v "$1" &> /dev/null; then
    echo "  ✓ $1"
  else
    echo "  ✗ $1 — install with: $2"
    MISSING=true
  fi
}

MISSING=false
check_command "fnm" "brew install fnm"
check_command "psql" "brew install postgresql@17"
check_command "pdftotext" "brew install poppler"
check_command "tesseract" "brew install tesseract"

if [ "$MISSING" = true ]; then
  echo ""
  echo "Please install missing prerequisites and re-run this script."
  exit 1
fi

# Node.js
echo ""
echo "Setting up Node.js..."
fnm use 22 || fnm install 22
npm install

# Environment file
echo ""
if [ ! -f .env ]; then
  echo "Creating .env from .env.example..."
  cp .env.example .env
  echo "  ✓ .env created — edit it with your settings if needed"
else
  echo "  ✓ .env already exists"
fi

# Database
echo ""
echo "Setting up database..."
if psql -lqt | cut -d \| -f 1 | grep -qw rmbl_knowledge_hub; then
  echo "  ✓ Database 'rmbl_knowledge_hub' already exists"
else
  echo "  Creating database 'rmbl_knowledge_hub'..."
  createdb rmbl_knowledge_hub
  echo "  ✓ Database created"
fi

# Schema: the committed baseline (Neon schema 2026-12-31, Payload tables
# included), the reference tables, then any migration newer than the baseline.
# Only on an empty database: an existing one keeps its schema and just gets
# pending migrations.
TABLES=$(psql rmbl_knowledge_hub -Atc "select count(*) from pg_tables where schemaname='public'")
if [ "$TABLES" = "0" ]; then
  echo "  Loading schema baseline..."
  psql rmbl_knowledge_hub -X -q -v ON_ERROR_STOP=1 -f scripts/sql/baseline/schema.sql > /dev/null
  psql rmbl_knowledge_hub -X -q -v ON_ERROR_STOP=1 -f scripts/sql/baseline/reference-data.sql > /dev/null
  npx tsx scripts/migrate.ts --bootstrap
  echo "  ✓ Baseline loaded"
else
  echo "  ✓ Database already has $TABLES tables — keeping its schema"
fi
echo "  Applying pending migrations..."
npx tsx scripts/migrate.ts --apply
echo "  ✓ Schema up to date"

echo ""
echo "The database now has the full schema but no content. To get data:"
echo "  - a dump from another maintainer:  pg_restore --data-only -d rmbl_knowledge_hub <dump>"
echo "    (or restore a nightly production dump: npm run restore:list / restore:db)"
echo "  - or rebuild from sources with the staged refresh in the Knowledge Commons manual."
echo ""

echo "================================="
echo "Setup complete!"
echo ""
echo "Next steps:"
echo "  1. Edit .env with your settings (DATABASE_URL, PAYLOAD_SECRET, etc.)"
echo "  2. Load data (see above)"
echo "  3. Start the dev server: npm run dev"
echo "  4. Visit http://localhost:3000"
echo ""
