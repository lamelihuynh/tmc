package vn.tmc.auditadmin.application.port.in;

import vn.tmc.platform.security.Principal;

/** NFR-01: an authenticated caller was refused by this service; the refusal is audited. */
public interface IRecordAccessDenied {
  /**
   * @param caller who was refused, never null (unauthenticated requests are not audited)
   * @param resource what they asked for, e.g. the request path
   */
  void accessDenied(Principal caller, String resource);
}
