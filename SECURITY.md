# Security policy

## Reporting vulnerabilities

Please use the repository's [Security tab](https://github.com/AlwIkigai/supabase-debaise-rawr/security) and select **Report a vulnerability** if private vulnerability reporting is available. If it is not, contact the maintainer privately through a known contact channel. Do not publish exploit details, secrets, personal data or proof-of-concept attacks in public issues or pull requests.

Include affected versions or commits, impact, reproduction steps in an isolated environment, and suggested mitigation if available. Redact credentials and user data. The project is maintained on a best-effort basis; no response-time guarantee is made.

## Safe development

- Use your own local or disposable Supabase project. Production infrastructure and admin accounts are not shared with contributors.
- Never commit environment files, database passwords, service-role or secret keys, personal access tokens, or admin credentials.
- The Supabase URL and publishable key are intentionally browser-visible. They do not replace RLS, database grants, server-side authorization, rate limits or input validation.
- Keep privileged operations server-side. Do not bypass admin checks, expose private schemas or weaken RLS for convenience.
- Test migrations, authorization, and potentially disruptive behavior in an isolated environment. Do not load-test or probe the hosted game without explicit permission.
- If a credential is exposed, notify the maintainer privately and revoke or rotate it promptly. Removing it from the latest commit alone is insufficient.

## Supported versions

Security fixes are considered for the current main branch and live release on a best-effort basis.
