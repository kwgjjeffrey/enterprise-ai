# Recruitment Superpower development

- Keep the single discovery entry in root SKILL.md. Module SKILL.md files contain consumer instructions without YAML frontmatter. Keep development constraints here and in module AGENTS.md files.
- The runtime source belongs in local-runtime/. Keep setup, action and semantics operations in their owning modules. Shared helpers go in utils/.
- Publish an independently versioned Skill archive and per-platform Rust runtime archive. Package only the skill-project.json artifact whitelist ; metadata and invocation bindings stay on the independent Semantics service.
- Install real downloaded artifacts into an external immutable version store. Never register a source checkout as the installed Skill.
- Use the configured HTTPS release channel. Signed release manifests record source commits, component versions, artifact sizes and SHA-256. User configuration, conversation artifacts and receipts live outside the immutable packages.
- Verify first installation, same-version reuse, failure retention, update and rollback from temporary installation directories. Verify chat and page actions against the packaged runtime.
- The root Skill starts with the recruiting page map (Talent/Application first), view the needed contract then act, or act directly on a known contract. Search is fallback discovery for unfamiliar capabilities. Every action requires an explicit asset path; the chat connection determines the browser tab, and the asset determines the target page even when another page is open. Prerequisite checks and corner cases follow those paths.
- Consumer commands use the runtime-provided RECRUITMENT_SKILL_DIR. Verify natural-language tasks from an installed artifact with an unrelated working directory.
- RECRUITMENT_SKILL_DIR and every Agent-visible Skill path must name the registered Skill entry (normally ~/.agents/skills/recruitment-superpower), without resolving its symlink. Version-store paths are installer internals only.

- Public page contracts have section parameters and separately addressed form pages. Do not advertise private UI surface names, display names, output types or bare browser-state choice sources.
