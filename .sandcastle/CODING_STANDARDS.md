# Coding Standards

## Style

- Comment blocks of code to describe their effects, avoid commenting every line unless it's relevant
- // start comments with a lowercase letter
- npm-based projects should have build, test, lint scripts that you can utilize
- avoid writing if blocks without curly braces, even for single statements
- for node: use `for (const var of list) { ... }` style syntax over `.forEach` notation
- avoid `filter(...).find(...)` patterns, favor singular `for` loops instead
- Use camelCase for variables and functions
- Use PascalCase for classes and types
- Prefer named exports over default exports
- All functions must be well documented with JSDoc headers
- Always use strict equality (`eqeqeq: error`)
- Avoid `any` types (`no-explicit-any: warn`) — prefer proper types or `unknown`
- Unused variables are errors — prefix with `_` to suppress (e.g. `_unused`)
- Use `const` by default
- Do not leave commented-out code or TODO comments in committed code

## Testing

- Use vitest for testing
- Every public function must have at least one test
- Use descriptive test names that explain the expected behavior

## Verification

Before committing, always run:

```bash
npm run build
npm run test
npm run lint
npm run format
npm run format:fix # to auto-fix formatting issues
```

## Architecture

- Keep modules focused on a single responsibility
- Prefer composition over inheritance
- Node.js (see `.nvmrc` for current version)
- ESM modules (`"type": "module"`) with strict TypeScript (`"strict": true`)

## Documentation

- Keep README.md up to date when changes are made that affect usage
- When design decisions must be checked or changed, refer to **docs/adr/index.md** to see all prior decisions that we've made.