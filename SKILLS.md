# Ember Agents — Skills & Rules Guide

## Skills (`.ember/skills/<name>/SKILL.md`)
Skills inject reusable instructions into Ember Agent runs.

### Creating a Skill
- **UI**: Open **Ember AI → Skills**, fill in Name, Description, Trigger, and Markdown body, then click **Create Skill**.
- **Command Palette**: Run `Ember AI: Create Skill` (`ember-ai.createSkill`).
- **Manual File**: Create `.ember/skills/<skill-name>/SKILL.md`:

```markdown
---
name: strict-ts-reviewer
description: Review TypeScript changes for null safety and strict types
trigger: glob
globs: ["**/*.ts", "**/*.tsx"]
---

- Check for unhandled null/undefined paths.
- Verify all exported functions have explicit return types.
```

### Skill Triggers
- `manual`: Loaded only when invoked explicitly via `/skill <name>`, **Run Skill** (`ember-ai.runSkill`), or the Skills view **Run** button.
- `always_on`: Injected into every enabled agent run.
- `model_decision`: Injected when keywords from `name` / `description` match the user goal.
- `glob`: Injected when the active editor file matches one of `globs`.

Enable or disable any skill in **Ember AI → Skills** (persisted in `.ember/agents.json`).

---

## Rules (`.ember/rules/*.md` and `AGENTS.md`)
Rules define workspace coding and safety constraints.

### Creating a Rule
- Run `Ember AI: Create Rule` (`ember-ai.createRule`), or run `/learn <rule text>` in Chat, or create `.ember/rules/<rule-name>.md`:

```markdown
---
name: no-console-secrets
trigger: always_on
---

Never log API keys, tokens, or credentials to stdout or artifacts.
```

- Root `AGENTS.md` is automatically parsed as an `always_on` rule unless overridden by frontmatter.
- Supports `always_on`, `model_decision`, `glob`, and `manual` triggers.
