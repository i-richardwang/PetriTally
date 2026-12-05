# Accounts

Authentication uses [Better Auth](https://better-auth.com) backed by PostgreSQL at `/api/auth/*`. There is no self-service sign-up; accounts sign in with email and password.

- **Roles**: `admin` manages accounts under **Users** and shared Workers; `member` uses the workbench, manages personal Workers, and changes their own password.
- **Lifecycle**:
  - **Suspend**: Immediately ends browser sessions, blocks sign-in, and rejects API keys, OAuth tokens, and personal Worker tokens (`403`) until reinstated.
  - **Delete**: Removes the account, sessions, personal photo inbox entries, and personal Workers while preserving experiment records.
- **Bootstrap**: Initial admin credentials and public origin (`BETTER_AUTH_URL`) are configured via [`.env.example`](../.env.example).
- **Programmatic access**: Under **Integrations**, each account can issue scoped personal API keys (`Experiment records`, `Image annotation`, `Corpus transfer`) and revoke authorized MCP OAuth clients.
