# NamaCut setup and deployment

The browser editor can run without an account service. Accounts, journal writes, and explicit cloud backups require a Supabase project that you own. This repository does not contain hosted project credentials and does not create a hosted database, SMTP account, domain, or deployment automatically.

## 1. Verify the local application

Use Node.js 24, then run these commands from the project directory:

```sh
npm ci
node scripts/doctor.mjs --offline --allow-unconfigured
npm run lint
npm run typecheck
npm test
npm run build
npm run dev
```

The `--allow-unconfigured` flag explicitly accepts local-only operation. Without it, missing Supabase settings make the doctor exit with status 1. Neither mode invents credentials. `--offline` checks local prerequisites and configuration syntax without contacting a backend.

## 2. Create a hosted Supabase project

1. Create a project in your own Supabase account. Choose the region, plan, database password, and backup policy appropriate for your users. Keep the database password out of browser settings.
2. From the project's Connect/API settings, copy its **Project URL** and **publishable key**. A legacy `anon` JWT is also accepted by the current integration. The application's variable retains the name `NEXT_PUBLIC_SUPABASE_ANON_KEY` for either public-key format.
3. Run the setup helper in an interactive terminal:

   ```sh
   node scripts/configure-supabase.mjs
   ```

4. Paste only those two public settings when prompted. The helper validates their syntax and writes `.env.local`. An existing file requires typing `REPLACE`; unrelated settings remain intact. Key values are not included in success/error output. The terminal may echo the public key as you type or paste it.
5. Restart the development server. For a production host, add the same public settings to its **build environment** and rebuild; Next.js embeds `NEXT_PUBLIC_` values in browser bundles. Server and browser values must point to the same project.

Never use a `service_role` JWT, `sb_secret_` key, database password, or user access token in any `NEXT_PUBLIC_` variable. Privileged keys bypass normal RLS protection. If one was already exposed, remove it and rotate it in Supabase.

## 3. Apply the database migrations in order

For a new hosted project, use its SQL editor and execute the complete files in this order:

1. `supabase/migrations/20261129000000_initial.sql` — public usernames, private profile fields, community posts/votes, RLS, and account/profile/vote functions.
2. `supabase/migrations/20261129010000_cloud_projects.sql` — owner-only cloud project metadata and private `project-backups` storage chunks.

Wait for the API schema cache to refresh, then run:

```sh
node scripts/doctor.mjs
```

The doctor sends an Auth health request and zero-row REST requests. It never creates an account, database row, or storage object. It checks public initial-schema endpoints and expects anonymous access to cloud metadata to be denied. It cannot prove all RLS policies, email delivery, or private bucket behavior with only a public API key.

The cloud migration creates a **private** `project-backups` bucket with an **8 MiB** object limit and `application/octet-stream` uploads. Archives are split into chunks no larger than that limit. Keep the Supabase project's global storage object limit at **at least 8 MiB**; raising it does not bypass the bucket's own limit. Cloud transfer is an explicit action, not automatic uploading during local editing.

The migration path can also be managed with the Supabase CLI after you install it, sign in, and explicitly link this directory to your project. Review the target project before `supabase db push`; that command changes a database. Do not run a database reset against a hosted project.

## 4. Configure email and redirects

In hosted Supabase Auth:

- Enable email/password signup and email confirmation.
- Configure a real SMTP provider and verified sender. These provider credentials belong in Supabase's server-side Auth settings, not in this web app's public variables.
- Set **Site URL** to the exact application origin being tested or deployed.
- Add the exact `/auth/callback` URL and `/auth/callback?next=/reset-password` URL under that origin to the redirect allowlist. Use separate exact entries for each trusted development/staging/production origin. Avoid broad production wildcards.
- Use HTTPS in production. The development defaults are `http://localhost:3000` and, for the current local preview, `http://127.0.0.1:3030`; they are distinct browser origins and maintain separate browser storage/cookies.

The committed `supabase/config.toml` configures **local** email capture only. It does not enable a production SMTP sender and is not automatically pushed to hosted Auth settings.

## 5. Test a configured backend before opening registration

Use disposable accounts belonging to you, without publishing private information:

1. Register an account, receive and follow the confirmation message, sign in, refresh a protected page, and sign out.
2. Request a password reset, follow the email link, change the password, and verify that the old password no longer works. Check expired links too.
3. Save profile fields; verify country and age range are not exposed in public profile queries.
4. Publish, vote, undo the vote, edit and delete your own community post. Check pagination and error feedback.
5. Back up a local project to the cloud, reload, restore it, and confirm picture/audio/media are intact. Test a backup larger than 8 MiB to exercise multiple chunks.
6. Sign in with a second account. Confirm it cannot list, read, modify, delete, or download the first account's cloud metadata or storage chunks, even when requesting a known object path. Confirm it cannot edit the first account's posts or private profile.
7. Verify backups, storage/egress quotas, rate limits and moderation/reporting operations for the deployment. The doctor does not replace these tests.

## Optional: run Supabase locally later

This requires a compatible container runtime plus Supabase CLI **2.108 or newer**, including current v3. Neither is installed by the application setup scripts. Use the official installation instructions for your operating system; no local stack was started by adding this configuration file.

The repository already includes `supabase/config.toml`, so do not initialize over it. From the project directory:

```sh
supabase start
supabase status
```

Copy the **actual local Project URL and public key printed by your CLI** into the interactive configuration helper. The first startup applies the committed migrations. To reapply migrations to a disposable local database, `supabase db reset` recreates its data; use that only when you intend to discard local test data.

With the committed default ports, Studio is at `http://127.0.0.1:54323` and captured test mail is at `http://127.0.0.1:54324`. Local messages are captured there rather than delivered to real inboxes. Postgres major version is set to 17 for this local stack; match it to the hosted database before using CLI diff/migration workflows. Stop services with `supabase stop` when finished.

## Container deployment

The Dockerfile expects `output: "standalone"` in Next.js configuration. It installs dependencies in a build stage and runs the traced server as the non-root `node` user on port 3000. Environment files, local caches, dependencies, and temporary media are excluded from the build context.

For a local-only image:

```sh
docker build -t namacut .
docker run --rm -p 3000:3000 namacut
```

For an image connected to Supabase, first set the two **public** values in the build process environment, then pass them by name:

```sh
docker build --build-arg NEXT_PUBLIC_SUPABASE_URL --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY -t namacut .
docker run --rm -p 3000:3000 namacut
```

The image stores those browser-public values for both build and server runtime. They are not secrets. Do not pass SMTP credentials, service-role keys, database passwords, or personal tokens as build arguments. Changing the public project settings requires a rebuild. Place the container behind your platform's HTTPS endpoint, configure its real origin in Supabase Auth, and run the signed-in checks above.

The Dockerfile has not been validated by building or running Docker on a machine without a container runtime. Likewise, the CI file becomes active only after this project is stored in a GitHub repository; adding the file does not create or publish a repository.

## Setup command reference

```sh
node scripts/doctor.mjs --help
node scripts/doctor.mjs --offline
node scripts/doctor.mjs --offline --allow-unconfigured
node scripts/doctor.mjs --mode production --timeout-ms 15000
node scripts/doctor.mjs --json
node scripts/configure-supabase.mjs --help
node --test tests/setup.test.mjs
```

The doctor never prints credential values. JSON mode includes check codes, statuses and loaded file **names**, not contents. Nonzero status means a failed prerequisite/configuration/live probe. No option skips secret-key rejection. The interactive helper accepts no URL/key command-line flags and has no automatic overwrite flag.

## Source references

- [Supabase local CLI configuration](https://supabase.com/docs/guides/local-development/cli/config)
- [Supabase API key types](https://supabase.com/docs/guides/getting-started/api-keys)
- [Supabase CLI installation and local stack](https://supabase.com/docs/guides/local-development/cli/getting-started)
- [Next.js standalone output](https://nextjs.org/docs/app/api-reference/config/next-config-js/output)
- [Next.js public environment variables](https://nextjs.org/docs/app/guides/environment-variables)
