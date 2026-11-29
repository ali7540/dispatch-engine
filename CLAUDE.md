# CLAUDE.md

The canonical agent instructions live in AGENTS.md so other coding tools can share them.
Claude Code: everything below is imported and applies in full.

@AGENTS.md

## Claude Code specifics
- Topic rules: `.claude/rules/` (unscoped rules always load; path-scoped rules load when you read or edit matching files).
- Workflows: run `/start-task T<NN>` at the beginning and `/finish-task T<NN>` at the end of every session. Use `/fix-bug` for any defect. Use `/prepare-checkpoint R<N>` on review-checkpoint tasks.
- Run `/context` if you are unsure whether a rule file loaded.
