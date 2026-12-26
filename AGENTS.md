# MANA NELA SIRI engineering standards

AETERNA WEBSITES maintains this client project. These standards are mandatory throughout the repository.

## Ownership and safety

- Work only in `C:\Projects\mana-nela-siri-frontend` on `feature/hari-frontend-v2`. Never touch other projects or worktrees.
- Manikanta owns frontend development. The co-founder owns backend development. Never modify backend files without explicit authorization.
- Preserve all existing developer work. Never delete or overwrite existing work without approval.
- Stop and ask for clarification whenever requirements are uncertain.
- Never disable sandbox or Git security protections.

## Engineering quality

- Write readable, maintainable, scalable production-quality code. Every file, folder, component, function and dependency must have a justified purpose.
- Use consistent naming and strict TypeScript. Avoid unnecessary uses of `any`, magic numbers, dead code, duplication and unnecessary abstractions.
- Separate concerns and give each module a single responsibility. Keep components focused and reusable. Apply DRY and KISS without adding artificial complexity.
- Explain non-obvious business logic with meaningful comments. Omit comments that repeat the code.
- Preserve existing branding, UI, animations and functionality.

## Architecture

- Organize frontend code into feature modules, components, API clients, hooks, types, utilities and configuration as appropriate. Create folders only when needed.
- Centralize API communication, currency formatting and shared validation.
- Treat the backend as authoritative for prices, inventory, shipping, payments and orders.
- Never fabricate commercial data or API responses. Clearly distinguish demonstration functionality from production functionality in code, UI and documentation.

## Security

- Never expose secrets, credentials or private API keys.
- Never rely on frontend-only authentication or authorization. Enforce access controls on the backend.
- Validate inputs and handle API failures safely. Never bypass security protections to make an operation appear successful.
- Protect customer personal information. Keep sensitive data out of logs and error messages.

## Quality assurance

For every implementation, follow these steps.

1. Inspect the existing architecture, requirements and project coordination document.
2. Identify the minimum changes needed to satisfy the requirements.
3. Implement only the approved task.
4. Review every changed file and every changed line, including new files.
5. Check for regressions, security issues and unnecessary complexity.
6. When authorized, run relevant type checks, lint checks, tests and production builds.
7. Claim a check passed only if it was actually executed and succeeded.
8. Report unresolved issues, failed checks and skipped validation honestly.
9. Update relevant documentation within the approved scope.

## Git and GitHub

- Maintain a clear development history with small, meaningful, reviewable commits that follow Conventional Commits.
- Review the staging scope before using any broad `git add` command. Prefer staging specific files.
- Never commit secrets, dependencies, generated output, temporary files or historical backups.
- Review the staged diff before committing.
- Push only approved frontend changes and only to `feature/hari-frontend-v2`.
- Never force-push or merge directly into `main` without explicit approval. Use reviewed pull requests for integration.

## Token efficiency

- Use targeted file inspection. Avoid unnecessary full-repository scans and repeated file reads.
- Reuse verified findings when they still apply. Do not repeat completed development phases.
- Keep explanations concise. Preserve all required reviews, validation, clarification and reporting.

## Reporting

Keep task completion reports under 150 words. Cover changed files, validation results, blockers and Git status.
