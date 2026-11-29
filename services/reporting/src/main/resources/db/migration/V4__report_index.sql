-- Attendance report and dashboard (FR-24, FR-25): they read one factory over a time range, which the
-- per-employee indexes of V2 do not serve.
CREATE INDEX attendance_projection_factory_time
    ON attendance_projection (factory_code, scanned_at);
