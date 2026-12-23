export function installCommands(base: string) {
  const zip = `${base}/for-agents/skill.zip`;
  const unpack = (dir: string) => `mkdir -p ${dir} && curl -fsSL ${zip} -o /tmp/reslope-skill.zip && unzip -o /tmp/reslope-skill.zip -d ${dir}`;
  return {
    claude: unpack("~/.claude/skills"),
    codex: unpack("~/.agents/skills"),
    agents: `curl -fsSL ${base}/for-agents/AGENTS.md -o /tmp/reslope-agents.md && touch AGENTS.md && awk '/^<!-- reslope skill_version:/{skip=1} !skip{print} /^<!-- \\/reslope -->/{skip=0}' AGENTS.md > AGENTS.md.tmp && cat /tmp/reslope-agents.md >> AGENTS.md.tmp && mv AGENTS.md.tmp AGENTS.md`,
    cursor: `mkdir -p .cursor/rules && curl -fsSL ${base}/for-agents/cursor-rule.mdc -o .cursor/rules/reslope.mdc`,
  };
}
