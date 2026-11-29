package vn.tmc.hrintegration.application.port.in;

import java.util.UUID;

/** No sync log row for this attendance event (HTTP 404). */
public class SyncRecordNotFoundException extends RuntimeException {
  public SyncRecordNotFoundException(UUID eventId) {
    super("no HR sync record for event " + eventId);
  }
}
