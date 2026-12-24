# Frontend validation

Run from the repository root with Node 22.17 or newer in the Node 22 line.
Use `npm ci` for a clean install from the root lockfile.

| Command | Scope |
| --- | --- |
| `npm run lint` | ESLint recommended rules and React hook usage in src and the Vite config. Warnings fail CI. |
| `npm run format:check` | Prettier checks frontend TypeScript and tooling files. See exceptions below. |
| `npm test` | Vitest discovers tests only under the root src directory. |
| `npm run typecheck` | Strict TypeScript checks for src, including tests. |
| `npm run build` | TypeScript followed by a production Vite build into dist. |

The frontend workflow runs on pull requests and pushes to feature/hari-frontend-v2.
It needs only repository read access and no database, backend secrets or deployment permissions.

## Boundaries

- Babel parses TypeScript for ESLint because the available typescript-eslint parser excludes TypeScript 7. The compiler checks unresolved and unused names. ESLint 9 is deprecated. Upgrade ESLint and the Babel parser together once the Node baseline supports Babel 8 (22.18+ on Node 22).
- App.tsx has pre-existing formatting differences. Prettier checks syntax-tree stability there without enforcing a full reformat. The untracked cinematic component is outside the style check. Revisit both when approving dedicated formatting work.
- Tests cover INR formatting, invalid display values, stored rupee conversions and demo cart arithmetic. They do not exercise browser storage APIs, React rendering, accessibility, live inventory, shipping, payments or backend contracts. No coverage percentage is asserted.
