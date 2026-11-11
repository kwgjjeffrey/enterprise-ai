# Setup

Install or manage Recruitment Superpower and its Rust runtime from the signed HTTPS release channel. Python 3.9+, curl, OpenSSL and a signed-in Codex CLI are the local prerequisites.

In a normal terminal, run `sh "$HOME/.agents/skills/recruitment-superpower/setup.sh"`. It checks the installation, opens the recruiting application and starts the runtime. Repeating it reuses a healthy matching runtime. A conflicting port is reported with the owning process when available.

Use `"${RECRUITMENT_PYTHON:-python3}" "$HOME/.agents/skills/recruitment-superpower/setup/scripts/manage_skill_installation.py" check` to check installed component versions and available updates. Use `upgrade` to download and activate newer components. Use `rollback` to activate the prior installation. These operations preserve runtime data and configuration. After an update or rollback, restart a running daemon to load the selected components.

Use `start`, `status`, `stop` or `restart` for the runtime lifecycle. `start --no-open` starts from a terminal without opening another browser tab. A live runtime is stopped only when its process identity matches the saved discovery record.

Each command prints the installed Skill and runtime versions. Download, validation or activation failure preserves the current installation and reports an error.
