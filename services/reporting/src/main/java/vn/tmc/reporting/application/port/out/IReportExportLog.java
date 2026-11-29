package vn.tmc.reporting.application.port.out;

import java.util.UUID;
import vn.tmc.reporting.domain.ReportPeriod;

/**
 * Driven port: the trace of a report export (FR-28, UC-10 step 6).
 *
 * <p>Limitation: reporting has no audit outbox, so the only adapter writes a log line. A durable
 * audit entry in audit-admin needs an outbox written with the export, as the other services do.
 */
public interface IReportExportLog {
  void exported(UUID actor, String factoryCode, ReportPeriod period, int rows);
}
