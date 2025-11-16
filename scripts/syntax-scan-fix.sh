\
#!/usr/bin/env bash
# syntax-scan-fix.sh — scan & auto-fix common parse-time issues in .js/.cjs
# Usage: ./scripts/syntax-scan-fix.sh [project-root]
set -euo pipefail

ROOT="${1:-.}"
cd "$ROOT"

echo "[scan] collecting .js/.cjs files under: $PWD"
mapfile -t FILES < <(find . -type f \( -name '*.js' -o -name '*.cjs' \) -not -path './node_modules/*')

if [ "${#FILES[@]}" -eq 0 ]; then
  echo "[info] no .js/.cjs files found."
  exit 0
fi

echo "[fix] normalize encodings (remove BOM, convert CRLF->LF), replace smart quotes, remove stray leading backslashes"

# 1) Remove UTF-8 BOM (EF BB BF) at file start
for f in "${FILES[@]}"; do
  if head -c 3 "$f" | grep -q $'\xEF\xBB\xBF'; then
    tail -c +4 "$f" > "$f.__tmp__" && mv "$f.__tmp__" "$f"
    echo "  - removed BOM: $f"
  fi
done

# 2) Convert CRLF to LF (only if present)
for f in "${FILES[@]}"; do
  if grep -Iq . "$f"; then
    if file "$f" | grep -q 'CRLF'; then
      sed -i 's/\r$//' "$f"
      echo "  - CRLF->LF: $f"
    fi
  fi
done

# 3) Replace smart quotes with ASCII quotes
if command -v perl >/dev/null 2>&1; then
  perl -pi -e 's/[“”]/"/g; s/[‘’]/'\''/g' "${FILES[@]}" || true
  echo "  - normalized smart quotes -> ASCII quotes"
fi

# 4) Remove solitary backslash on the first line (common paste artifact)
for f in "${FILES[@]}"; do
  first="$(head -n1 "$f" || true)"
  if [ "$first" = '\' ]; then
    sed -i '1d' "$f"
    echo "  - removed stray backslash at line 1: $f"
  fi
done

echo "[check] running Node syntax check on each file..."
FAILED=0
for f in "${FILES[@]}"; do
  if ! node --check "$f" >/dev/null 2>&1; then
    echo "[bad] $f"
    node --check "$f" 2>&1 | sed -n '1,8p' || true
    FAILED=1
  fi
done

if [ "$FAILED" -eq 0 ]; then
  echo "[ok] All .js/.cjs files passed syntax check."
else
  echo "[warn] There are still files with syntax errors (listed above)."
  echo "       Open them and fix the indicated lines."
  exit 1
fi
