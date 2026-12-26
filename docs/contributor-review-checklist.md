# Contributor review checklist

Use this checklist for changes that cross more than one part of KESTREL, such as an app, a crate, a service, and the database layer.

## Scope

- Name every component changed and the contract between them.
- State what stays compatible and what needs a migration or a version note.
- Link the issue or design note that explains why the change is needed.

## Verification

- Run the focused tests for each changed component.
- Add an integration check when data crosses a service boundary.
- Test empty, invalid, and retry cases, not only the successful path.
- Confirm logs and error messages do not expose secrets or personal data.

## Documentation and release

- Update setup or operator notes when configuration changes.
- Add a changelog entry when behaviour visible to users changes.
- Note rollback steps for database or infrastructure changes.
- Ask a reviewer from each affected component to approve.
