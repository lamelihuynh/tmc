package vn.tmc.reporting.adapter.out.logging;

import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import vn.tmc.reporting.application.port.out.IReportExportLog;
import vn.tmc.reporting.domain.ReportPeriod;

/**
 * Writes each export as one WARN line, so it stands out in the service log. Not a durable audit
 * entry: the line is lost with the log and never reaches audit-admin (see {@link
 * IReportExportLog}).
 */
public class Slf4jReportExportLog implements IReportExportLog {
  private static final Logger LOG = LoggerFactory.getLogger(Slf4jReportExportLog.class);

  @Override
  public void exported(UUID actor, String factoryCode, ReportPeriod period, int rows) {
    LOG.warn(
        "REPORT_EXPORTED actor={} factory={} from={} to={} rows={}",
        actor,
        factoryCode,
        period.from(),
        period.to(),
        rows);
  }
}
