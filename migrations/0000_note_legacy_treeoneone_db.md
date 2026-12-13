# Legacy tables on `treeoneone_db`

This project binds to existing D1 database **treeoneone_db**
(`e8f1b10b-465a-4c0e-a165-68378f18ca08`), which already has unused experiment tables:

- `users(uid, name, jobs_done, jobs_created, last_active)`
- `submissions(id, uid, location, description, status, assigned_to, claimed_by)`

The app schema uses **`app_users`** (and `spots`, `photos`, `sessions`, …) so those
legacy tables are left untouched — no rename/drop required.
