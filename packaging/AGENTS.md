# Artifact release

- Add the canonical `page-runtime/contracts/*.ts` as the Builder SDK during packaging. The independently discoverable recruitment-builder Skill entry is mirrored from the signed source commit; never from an uncommitted working copy.

- Use release.json and release.py to package, publish, accept and promote the two components.
- Build from clean Git HEAD. Record its full commit in signed manifests. Include only the Skill whitelist only; do not bundle the service catalog. Ship runtime binaries separately.
- Keep signing keys outside the repository. RECRUITMENT_SIGNING_KEY points to a publisher-owned RSA private key.
- The configured SSH static provider uploads immutable versions and verifies bytes over HTTPS. Channel promotion follows isolated consumer acceptance and uses a remote lock plus prior-channel checksum.
- The generic artifact-release Skill currently supports GitLab and corporate CDN providers. This repository owns the SSH static provider while retaining immutable manifests, component versions and prepare/upload/verify/promote receipts.

- After signed-channel promotion, publish only the verified consumer artifact tree with publish_skill_repository.py. The GitHub repository registers npx installs and update checks; never upload the full ATS checkout, local state, credentials or evaluation data.
