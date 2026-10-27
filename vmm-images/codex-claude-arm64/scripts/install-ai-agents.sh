#!/bin/sh
set -eu

CODEX_VERSION=0.164.0
CLAUDE_CODE_VERSION=2.1.311

command -v node >/dev/null
command -v npm >/dev/null

npm install --global --ignore-scripts=false \
  "@openai/codex@${CODEX_VERSION}" \
  "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}"

codex --version
claude --version

claude_path="$(command -v claude)"
ln -sfn "$claude_path" /usr/local/bin/claude-code

install -d -m 0755 /etc/vapp
{
  printf 'codex=%s\n' "$CODEX_VERSION"
  printf 'claude-code=%s\n' "$CLAUDE_CODE_VERSION"
} > /etc/vapp/ai-workstation-versions
chmod 0644 /etc/vapp/ai-workstation-versions
