# Commit and push changes

After completing and validating each requested change, create a commit containing
only the files changed for that request and push that commit to the current
branch's configured remote.

- Run the relevant tests, checks, or build before committing. For documentation-
  only changes, review the diff.
- Inspect `git status` and the staged diff before committing. Stage specific
  paths; never use `git add .` or `git add -A`.
- Preserve pre-existing user changes. Do not include them in the commit unless
  the user explicitly asks.
- Use a concise commit message that describes the change. Include the required
  `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>` trailer.
- Push to the configured remote and current branch after the commit. Never
  force-push or rewrite published history.
- If committing or pushing is blocked (for example, no upstream is configured
  or the push is rejected), report the specific issue and do not claim success.
- Never commit secrets, credentials, local environment files, or generated
  artifacts.
