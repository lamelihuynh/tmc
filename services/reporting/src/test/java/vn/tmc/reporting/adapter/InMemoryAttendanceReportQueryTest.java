package vn.tmc.reporting.adapter;

import vn.tmc.reporting.adapter.out.inmem.InMemoryAttendanceReportQuery;
import vn.tmc.reporting.adapter.out.inmem.InMemoryPresenceRepository;
import vn.tmc.reporting.application.port.out.IAttendanceReportQuery;
import vn.tmc.reporting.application.port.out.IPresenceRepository;

class InMemoryAttendanceReportQueryTest extends AttendanceReportQueryContract {
  private final InMemoryPresenceRepository scans = new InMemoryPresenceRepository();
  private final InMemoryAttendanceReportQuery reports = new InMemoryAttendanceReportQuery(scans);

  @Override
  IPresenceRepository scans() {
    return scans;
  }

  @Override
  IAttendanceReportQuery reports() {
    return reports;
  }
}
