# Troubleshooting

This guide covers common local setup, database, service, and build problems in KESTREL.

## Before you start

1. Check the Node.js version in `.nvmrc` and the Rust toolchain in `rust-toolchain.toml`.
2. Install JavaScript dependencies from the repository root with the package manager named in the README.
3. Confirm that Docker is running if your local setup uses containers for the database or services.
4. Keep the full error output from the first failing command. Later errors often follow from the first one.

## Dependencies do not install

- Switch to the Node.js version in `.nvmrc`, then remove `node_modules` and install again.
- Confirm that the Rust toolchain matches `rust-toolchain.toml` with `rustc --version` and `cargo --version`.
- Check network access to the package registries, or use your organisation mirror if one is required.
- If a native build fails, read the compiler error and install the system libraries named in the contributing guide.

## The database does not start or connect

- Confirm that the database container or local service is running and healthy.
- Check that the database URL, user, password, host, and port in your local environment match the running service.
- Make sure the configured port is not already used by another database.
- Run migrations from the repository root using the documented command, then restart the affected service.

## A service or app does not start

- Start one service at a time and read its startup logs.
- Check for missing environment variables before changing code.
- Confirm that dependent services, such as the database and auth service, are already running.
- If the port is in use, stop the other process or change the local port in both the service and client configuration.

## Auth or API requests fail

- Check that the client is using the correct local API URL.
- Confirm that tokens and keys in your local environment belong to the local project, not another environment.
- Look at the service logs for the request ID or error code returned to the client.
- Test the same request with a small example from the API documentation to separate client setup from server behaviour.

## Tests fail

- Run the single failing test or package first.
- Check whether the test needs a running database or seeded data.
- Run tests from a clean checkout to see whether the failure exists without your changes.
- Note your operating system and toolchain versions when reporting the failure.

## Reporting a problem

Open an issue with your operating system, Node.js and Rust versions, the command you ran, relevant logs with secrets removed, and steps to reproduce the problem.
