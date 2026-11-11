# Setup implementation

- Own install, check, upgrade, rollback, start, stop and restart in manage_skill_installation.py.
- Serialize installation and activation. Validate downloads, archive paths and the staged binary before switching the stable link.
- Preserve configuration and artifacts outside the version store. Refuse unknown Skill directories. Migrate the earlier ATS development link only when its identity is verified.
