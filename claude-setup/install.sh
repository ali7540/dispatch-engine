#!/usr/bin/env bash
# Copies the Claude Code rules, skills and settings into .claude/ (run once from the repo root).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .claude
cp -R claude-setup/rules claude-setup/skills claude-setup/settings.json .claude/
echo "Installed into .claude/:"; find .claude -type f | sort
echo "You can now delete claude-setup/ (or keep it; it is ignored by the agent)."
