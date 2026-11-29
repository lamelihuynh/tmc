package vn.tmc.hrintegration.application.port.in;

import java.util.UUID;
import vn.tmc.hrintegration.domain.SyncStatus;

/**
 * A manual resend of a row that is already SYNCED, still being sent, or has no stored line (HTTP
 * 409).
 */
public class ResendNotAllowedException extends RuntimeException {
  private final SyncStatus status;

  public ResendNotAllowedException(UUID eventId, SyncStatus status, String reason) {
    super("HR sync record " + eventId + " cannot be resent: " + reason);
    this.status = status;
  }

  public SyncStatus status() {
    return status;
  }
}
