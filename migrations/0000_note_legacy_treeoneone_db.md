# Legacy D1 `treeoneone_db`

Account already has D1 database **treeoneone_db** (`e8f1b10b-465a-4c0e-a165-68378f18ca08`) with:

- `users(uid, name, jobs_done, jobs_created, last_active)`
- `submissions(id, uid, location, description, status, assigned_to, claimed_by)`

This app’s migrations create a different `users` table (`id`, `email`, `name`, `created_at`), so **binding the Pages project to `treeoneone_db` without renaming those tables will break migrations / runtime**.

**Recommended:** create a new D1 database named `treeoneone` and bind that as `DB`.

**If you insist on reusing `treeoneone_db`**, run this once in the D1 console before applying migrations (keeps old data under new names; does not drop):

```sql
ALTER TABLE users RENAME TO legacy_users;
ALTER TABLE submissions RENAME TO legacy_submissions;
```

Then set `database_id` / the Pages `DB` binding to `e8f1b10b-465a-4c0e-a165-68378f18ca08` and apply migrations.
