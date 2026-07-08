# Coding Standards

Warehouse Robotics Sim Coding Standards.

## Style

- Use camelCase for variables and functions
- Use PascalCase for classes and types
- Prefer named exports over default exports
- Use explicit `for..of` instead of `forEach`
- All functions must be well documented with JSDoc headers

## Testing

- Every public function must have at least one test
- Use descriptive test names that explain the expected behavior
- Document tests as well

## Architecture

- Keep modules focused on a single responsibility
- Prefer composition over inheritance

## Documentation

- Keep README.md up to date when changes are made that affect usage
- Update docs/ when project architecture or usage changes as well
     - This is more granular, such as how parts of the project change internally
     - This documentation serves as a technical & usage reference together, it describes how to use things, how they work internally, and records design decisions that were made
     - This should be kept up to date with separate documentation files for each logical part of the project (such as per file).
     - Err on the side of being more verbose here when adding changes here, we want to keep things up to date.