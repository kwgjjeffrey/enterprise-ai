# Workspace build tools

For new apps, use Agent App Builder at `$HOME/.agents/skills/agent-app-builder/SKILL.md`. Follow the [workspace installer](https://recruitment.zhiyuanwangluo.online/api/agent-apps/builder/install.txt) if missing. It combines Pages, Skills and local Daemons and manages versioned sharing. Use the installed [awesome-skill-maker](https://github.com/kwgjjeffrey/awesome-skill-maker/releases/latest) for Skill work. The modules below support existing projects.

| Build target | Module |
|---|---|
| Portable API-driven page or analytics report | [Page](page/SKILL.md) |
| Private typed table, file import or data update | [Table](table/SKILL.md) |
| Local knowledge draft; indexing is not defined yet | [Wiki](wiki/SKILL.md) |

Use the installed Recruitment Superpower entry supplied in `RECRUITMENT_SKILL_DIR` (normally `$HOME/.agents/skills/recruitment-superpower`). User-created tables and compiled pages are published through authenticated APIs without deploying or restarting a service. Keep local source in a user-selected directory. Each module gives its concrete commands and verification steps.
