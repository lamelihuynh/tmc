-- UC-11 search and export by target (FR-27): "everything that happened to this device or gate",
-- newest first. Same shape as the action and actor indexes in V2. Indexes need no GRANT: the
-- service login reads them through its SELECT on audit_entries.
CREATE INDEX audit_entries_target ON audit_entries (target, occurred_at DESC);
