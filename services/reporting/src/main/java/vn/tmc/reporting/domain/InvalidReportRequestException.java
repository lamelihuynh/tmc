package vn.tmc.reporting.domain;

/** A report filter that cannot be answered (bad period or factory code). Maps to HTTP 400. */
public class InvalidReportRequestException extends RuntimeException {
  public InvalidReportRequestException(String message) {
    super(message);
  }
}
