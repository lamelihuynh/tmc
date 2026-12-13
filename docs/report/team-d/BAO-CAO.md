# Báo cáo hiện thực hệ thống TMC

## Tech stack

Toàn bộ phiên bản dưới đây lấy từ `gradle/libs.versions.toml`, `package.json` của hai ứng dụng web và `docker/docker-compose.yml`.

| Lớp | Công nghệ | Phiên bản | Dùng ở đâu |
|---|---|---|---|
| Backend | Java (Temurin), Spring Boot (Web, JDBC, AMQP, Actuator), Gradle Kotlin DSL | 21, 3.3.5, 8.11.1 | 7 service, 3 simulator |
| Cơ sở dữ liệu | PostgreSQL, Flyway | 16, theo Spring Boot | Instance edge (5432) và central (5433), mỗi service một database |
| Message broker | RabbitMQ | 3.13 | Exchange `tmc.events`, queue theo bên nhận kèm DLQ |
| Cache | Redis | 7 | Giữ chỗ `jti`, anti-passback tại edge |
| Kiosk | SQLite (`sqlite-jdbc`), picocli | 3.46.1.3, 4.7.6 | Journal offline, giao diện dòng lệnh |
| Bảo mật | Nimbus JOSE + JWT, TOTP (RFC 6238, tự hiện thực) | 9.40 | JWT ES256, JWKS, QR ký JWS, MFA cho HR và Admin |
| Frontend | React, React Router, TypeScript, Vite | 18.3.1, 6.28.0, 5.6.3, 5.4.11 | web-portal, employee-app |
| QR trên điện thoại | `qrcode`, `jsQR`, WebCrypto (ECDSA P-256) | 1.5.4, 1.4.0 | employee-app: tạo, đọc QR và giữ khóa thiết bị |
| Kiểm thử | JUnit 5, AssertJ, Mockito, ArchUnit, Testcontainers, Vitest | 5.11.3, 3.26.3, 5.14.2, 1.3.0, 1.21.4, 2.1.5 | Unit, kiến trúc hexagonal, tích hợp, frontend |
| Chất lượng mã | Spotless + google-java-format, ESLint, Prettier | 6.25.0 / 1.24.0, 9.14.0, 3.3.3 | Chạy trong CI |
| Hạ tầng, CI | Docker Compose, GitHub Actions | | PostgreSQL, RabbitMQ, Redis chạy local, CI 5 job |

## 1. Kiến trúc tổng thể hệ thống

### 1.1 Bức tranh chung

Hệ thống theo kiến trúc microservices và event-driven. Có hai vùng: **edge** (mỗi nhà máy một vùng, gồm kiosk, gate-station, attendance, turnstile) và **central** (trụ sở, gồm identity, user-qr, reporting, hr-integration, audit-admin). Vùng edge vẫn chạy được khi mất kết nối về trụ sở. Mỗi service sở hữu một database riêng.

![Kiến trúc tổng thể](images/01-kien-truc-tong-the.png)

*Hình 1. Kiến trúc tổng thể*

### 1.2 Các thành phần

| Thành phần | Vùng | Cổng | Vai trò |
|---|---|---|---|
| kiosk (kiosk-simulator, trang `/kiosk`) | Edge | CLI | Quét QR, ghi journal trước khi gọi mạng, chạy offline |
| gate-station | Edge | 8081 | Điều phối luồng quét, quyết định mở cổng |
| attendance | Edge | 8082 | Nguồn dữ liệu chuẩn của chấm công, hiệu chỉnh, outbox |
| user-qr | Central | 8083 | Nhân viên, thiết bị, xác thực QR |
| identity | Central | 8087 | Đăng nhập, TOTP, cấp JWT, JWKS |
| reporting | Central | 8084 | Hiện diện, cảnh báo gian lận, báo cáo, dashboard |
| hr-integration | Central | 8085 | Đồng bộ sang HR/Payroll, đối soát, gửi lại |
| audit-admin | Central | 8086 | Nhật ký kiểm toán chỉ thêm, chuỗi băm |
| turnstile-simulator | Edge | 8090 | Giả lập cổng xoay |
| employee-app | Client | 5174 | Ứng dụng nhân viên |
| web-portal | Client | 5173 | Màn hình cho Quản đốc, HR, Admin, Lãnh đạo |
| RabbitMQ | Central | 5672 | Broker sự kiện, exchange `tmc.events` |
| PostgreSQL edge / central | Edge / Central | 5432 / 5433 | Cơ sở dữ liệu theo service |
| Redis | Edge | 6379 | Giữ chỗ `jti` dùng một lần, anti-passback |

### 1.3 Giao tiếp giữa các service

| Kiểu | Chi tiết |
|---|---|
| HTTP đồng bộ | kiosk → gate-station: `POST /kiosk/v1/scans`, header `Idempotency-Key` = `attempt_id` |
| | gate-station → user-qr: verify QR |
| | gate-station → attendance: `/internal/v1/attempts/**` |
| | gate-station → turnstile: lệnh mở cổng |
| | mọi service → identity: lấy JWKS để kiểm JWT |
| Sự kiện bất đồng bộ | Service ghi sự kiện vào bảng outbox cùng transaction với dữ liệu, rồi publish lên exchange `tmc.events` (Hình 2) |

![Luồng sự kiện](images/02-luong-su-kien.png)

*Hình 2. Luồng sự kiện qua outbox, exchange `tmc.events`, 3 queue và DLQ*

Routing key có dạng `nguồn.LoạiSựKiện`. Mỗi consumer dedup bằng `processed_messages` trong cùng transaction.

| Queue | Binding | Consumer |
|---|---|---|
| `tmc.reporting.attendance` | `attendance.*` | reporting |
| `tmc.hr.attendance` | `AttendanceConfirmed`, `AttendanceCorrected` | hr-integration |
| `tmc.audit.events` | `*.AuditRecorded` | audit-admin |

Mỗi queue có DLQ, sau 3 lần xử lý lỗi thông điệp được chuyển sang DLQ.

### 1.4 Bảo mật xuyên suốt

- identity cấp JWT ES256, hạn 15 phút, mọi service kiểm chữ ký qua JWKS (lưu đệm 5 phút).
- Thiếu hoặc sai token: gate-station và ba service trung tâm trả 401, attendance và user-qr trả 403. Đúng token nhưng sai vai trò hoặc nhà máy luôn là 403.
- Header dev (giả lập vai trò) chỉ bật ở profile `local`/`inmem`.
- RBAC và phạm vi nhà máy được kiểm trong từng use case, không chỉ ở controller.

## 2. Cơ sở dữ liệu của hệ thống TMC

### 2.1 Nguyên tắc

Database per service (ADR-10). Không có foreign key giữa các database, các bảng liên kết bằng khóa logic (mục 2.5).

### 2.2 Bảng tổng quan database

| Database | Máy chủ | Service | Bảng chính | Login |
|---|---|---|---|---|
| `attendance_edge` | Edge (5432) | attendance | `access_attempts`, `attendance_transactions`, `attendance_corrections`, `outbox_events` | `attendance` |
| `gate_store` | Edge | gate-station (profile `gate-store`) | `gates`, `outbox_events` | `gatestation` |
| `user_qr` | Central (5433) | user-qr | `employees`, `devices`, `outbox_events` | `userqr` |
| `identity` | Central | identity | `outbox_events` (tài khoản đang giữ trong bộ nhớ) | `identity` |
| `reporting` | Central | reporting | `attendance_projection`, `fraud_alerts`, `processed_messages` | `reporting` |
| `hr_integration` | Central | hr-integration | `sync_log`, `processed_messages` | `hrintegration` |
| `audit_admin` | Central | audit-admin | `audit_entries`, `processed_messages` | runtime `auditadmin_app` (chỉ INSERT/SELECT), Flyway chạy bằng owner `auditadmin` |

Dữ liệu ngoài PostgreSQL:

| Kho | Nội dung |
|---|---|
| Redis | `tmc:qr:jti:<jti>` (replay QR), `tmc:apb:last:<emp>`, `tmc:apb:pending:<emp>` (anti-passback) |
| SQLite của kiosk | `journal`, `device_keys`, `gates`, `employees`, `employee_factories`, `meta` |

### 2.3 ERD vùng edge

![ERD edge](images/03-erd-edge.png)

*Hình 3. ERD vùng edge*

- `attendance_transactions` có PK = `attempt_id`: một lượt quét không thể tính hai lần.
- `attendance_corrections` có `UNIQUE(original_attempt_id, revision)`: mỗi bản hiệu chỉnh có số phiên bản riêng.

### 2.4 ERD vùng central

![ERD central](images/04-erd-central.png)

*Hình 4. ERD vùng central*

- `devices`: unique một phần, mỗi nhân viên chỉ có một thiết bị `ACTIVE`.
- `attendance_projection`: PK `attempt_id`, có version guard, `fraud_alerts`: PK `(attempt_id, rule)`.
- `sync_log` giữ nguyên dòng đã gửi và `next_attempt_at` để gửi lại.
- `audit_entries`: `prev_hash`/`hash` unique, trigger chặn UPDATE/DELETE/TRUNCATE.

### 2.5 Khóa logic xuyên database

| Khóa | Đi qua |
|---|---|
| `attempt_id` | `Idempotency-Key` từ journal kiosk → `access_attempts` → `attendance_projection` / `sync_log.event_id` / `fraud_alerts` / đích của audit |
| `employee_uuid` | user-qr, attendance, reporting, hr-integration |
| `device_id` | `kid` của JWS trong QR |
| `gate_id` | gate-station, attendance, kiosk |
| `jti` | Redis, `access_attempts`, journal kiosk |


## 3. Kiosk, dịch vụ trung tâm và cổng thông tin

### 3.1 Giới thiệu cụm tính năng

Cụm tính năng này gồm kiosk offline, ba service trung tâm nhận sự kiện chấm công (reporting, hr-integration, audit-admin) và toàn bộ giao diện cho nhân sự trên web-portal. Cụm này không sửa dữ liệu chấm công gốc (thuộc attendance): nó tổng hợp, đồng bộ sang HR/Payroll trước hạn 12:00 ngày 1 hằng tháng, và ghi kiểm toán không sửa được.

| Module | Nội dung |
|---|---|
| kiosk-simulator | Kiosk offline: journal, kiểm chữ ký, replay, mở cổng |
| reporting | Hiện diện, cảnh báo gian lận, báo cáo theo ngày, dashboard |
| hr-integration | Đồng bộ HR/Payroll, đối soát, gửi lại, cảnh báo hạn chót |
| audit-admin | Nhật ký kiểm toán chỉ thêm, chuỗi băm SHA-256 |
| web-portal | Đăng nhập và mọi màn hình nhân sự |
| event consumers | RabbitMQ, DLQ, dedup `processed_messages` |

![Use case](images/10-use-case-team-d.png)

*Hình 5. Use case của kiosk, dịch vụ trung tâm và portal (11 use case, 6 actor)*

### 3.2 Cách hiện thực

#### 3.2.1 Kiến trúc thành phần

Ba service trung tâm theo hexagonal: inbound REST/listener → use case → domain → adapter JDBC/HTTP. Profile `local` dùng adapter in-memory, profile mặc định dùng JDBC. ArchUnit (`ArchitectureTest`) ép quy tắc phụ thuộc.

![Component](images/17-component-team-d.png)

*Hình 6. Component của reporting, hr-integration, audit-admin*

| SOLID | Áp dụng | Bằng chứng |
|---|---|---|
| S | Use case chỉ điều phối, luật nằm ở domain: `ImpossibleTravelRule`, `AuditHashChain` | `ProjectionTest`, `AuditTest` |
| O | Thêm luật gian lận bằng một lớp cài `FraudRule`, use case nhận `List<FraudRule>` nên không phải sửa | `ProjectionTest` (ca BD rồi LA cách 10 phút) |
| L | `HttpHrPayrollAdapter` và `SimulatedHrPayrollAdapter` thay nhau sau `IHrPayrollPort`, `JdbcAuditStore` và `InMemoryAuditStore` sau `IAuditStore` | `HttpHrPayrollAdapterTest`, `AuditStoreIT` |
| I | Port nhỏ theo việc: `IPresenceRepository`, `IFraudAlertStore`, `ISyncLogRepository`. `IAuditStore` không có hàm sửa, xóa | `AuditTest` (kiểm bằng reflection) |
| D | Use case phụ thuộc port, bootstrap chọn adapter JDBC hay in-memory theo profile | `ArchitectureTest` của từng service |

#### 3.2.2 Giao diện (UI/UX)

##### a) Mọi nhân sự: đăng nhập

![Đăng nhập có TOTP](images/ui-05-dang-nhap-totp.png)

*Hình 7. Màn hình đăng nhập, ô mã TOTP hiện với tài khoản HR và Admin*

- Ô TOTP chỉ hiện khi identity trả `MFA_REQUIRED`.
- Phiên lưu trong `sessionStorage`, gặp 401 thì quay về đăng nhập.
- Gặp 403 chỉ hiện thông báo thường, không đẩy ra khỏi phiên.

![Sai quyền 403](images/ui-04-sai-quyen-403.png)

*Hình 8. Quản đốc mở trang kiểm toán của admin: nhận thông báo 403*

##### b) Quản đốc: hiện diện và cảnh báo gian lận

![Hiện diện và cảnh báo](images/ui-02-hien-dien-canh-bao.png)

*Hình 9. Hiện diện theo nhà máy và bảng cảnh báo gian lận*

- Số người đang có mặt theo nhà máy (BD).
- Bảng cảnh báo gian lận từ `ImpossibleTravelRule`.

##### c) HR, Quản đốc: báo cáo chấm công và xuất CSV

![Báo cáo chấm công](images/ui-03-bao-cao-cham-cong.png)

*Hình 10. Báo cáo theo ngày và nút xuất CSV*

- Mỗi ngày: số nhân viên có mặt, số lượt vào, số lượt ra, tối đa 62 ngày.
- CSV tải qua header Bearer, token không nằm trong URL.
- Có ghi chú: chưa có dữ liệu theo nhóm/ca.

##### d) HR: đồng bộ HR/Payroll

![Đồng bộ HR](images/ui-06-dong-bo-hr.png)

*Hình 11. Banner hạn chót với đếm ngược và bảng đồng bộ*

- Banner hạn chót ở ba mức OK / WARNING / OVERDUE, đếm ngược tới 12:00 ngày 1.
- Bảng `sync_log`, nút gửi lại chỉ hiện với dòng `FAILED`, `UNKNOWN`, `RETRY_PENDING`.

##### e) HR: bất thường offline

![Bất thường HR](images/ui-07-bat-thuong-hr.png)

*Hình 12. Hàng đợi bất thường offline và panel hiệu chỉnh/xác minh*

- Hai loại: `TOKEN_REUSED_OFFLINE`, `ANTI_PASSBACK_OFFLINE`.
- Hiệu chỉnh và xác minh mở cổng thủ công thực hiện theo mã attempt, backend attendance từ chối thao tác trên dòng bất thường.

##### f) Admin: kiểm toán

![Kiểm toán](images/ui-08-kiem-toan.png)

*Hình 13. Tra cứu audit, kiểm chuỗi băm, xuất CSV*

- Bộ lọc: from, to, action, actor, target.
- Kết quả kiểm chuỗi hiển thị "Nguyên vẹn – đã kiểm 27 bản ghi".
- Tra cứu, xuất, kiểm chuỗi và truy cập bị từ chối đều được ghi lại vào audit.

##### g) Lãnh đạo: tổng quan

![Dashboard lãnh đạo](images/ui-09-dashboard-lanh-dao.png)

*Hình 14. Thẻ theo nhà máy và lưu lượng theo giờ*

- Chỉ số tổng hợp, không có mã nhân viên (NFR-01, UC-10 mục 1.3).

#### 3.2.3 Luồng hoạt động

##### Tiêu thụ sự kiện và phát hiện gian lận

![Tiêu thụ sự kiện](images/11-seq-tieu-thu-su-kien.png)

*Hình 15a. Tiêu thụ sự kiện: chống trùng và transaction*

![Phát hiện gian lận](images/11b-seq-phat-hien-gian-lan.png)

*Hình 15b. Bên trong handle(): upsert projection và ImpossibleTravelRule*

- Dấu `processed_messages` và dữ liệu ghi trong một transaction.
- Mỗi lượt quét là một dòng riêng (version guard), nên hiệu chỉnh của lượt cũ không đè lên lượt mới hơn.
- `ImpossibleTravelRule` dùng cửa sổ 60 phút.

##### Đồng bộ HR/Payroll

![Đồng bộ HR](images/12-seq-dong-bo-hr.png)

*Hình 16a. Đồng bộ HR khi nhận sự kiện*

![Đối soát HR](images/12b-seq-doi-soat-hr.png)

*Hình 16b. Job đối soát chạy mỗi phút: tra cứu HR trước khi gửi lại*

![State sync record](images/13-state-sync-record.png)

*Hình 17. Máy trạng thái của một bản ghi đồng bộ, theo mã HTTP HR trả về*

- `Idempotency-Key` = batch. Job đối soát lùi theo 1, 2, 4… phút, tối đa 1 giờ.
- Hiệu chỉnh gửi thành dòng riêng với `corrects_event_id`.

##### Nhật ký kiểm toán chỉ thêm

![Audit](images/14-seq-audit.png)

*Hình 18a. Ghi audit: AuditRecorded, append nối chuỗi băm*

![Kiểm chuỗi băm](images/14b-seq-kiem-chuoi-bam.png)

*Hình 18b. Admin kiểm tra chuỗi băm*

- Hai login database: runtime chỉ INSERT/SELECT, Flyway dùng owner.
- Trigger chặn UPDATE/DELETE/TRUNCATE, chuỗi SHA-256 nối `prev_hash` → `hash`.
- Advisory lock tuần tự hóa việc append, endpoint kiểm chuỗi phát hiện bản ghi bị sửa (ADR-16).

##### Đăng nhập và phân quyền

![Đăng nhập JWT](images/15-seq-dang-nhap-jwt.png)

*Hình 19. Đăng nhập, TOTP, JWT, JWKS (cách portal xử lý 401 và 403 ở mục a)*

##### Kiosk khi mất mạng

![Kiosk offline](images/16-activity-kiosk-offline.png)

*Hình 20. Kiosk offline: journal trước, kiểm tra, mở cổng, flush theo thứ tự*

- Ghi journal trước khi gọi mạng, offline kiểm chữ ký, replay R2 và cặp nhân viên/nhà máy.
- Flush về edge đúng thứ tự journal, con trỏ đồng bộ = `generatedAt` của edge.
- Kiosk bản nâng cấp đồng bộ đầy đủ một lần, `factoryCode` của cổng lấy từ bundle.

Các điểm đứt của ADR-11 xảy ra ở phía kiosk (phía gate-station và attendance đã có bằng chứng riêng):

| Điểm | Kiosk xử lý | Ca kiểm thử trong `KioskAppTest` |
|---|---|---|
| P1, P5 | Mất phản hồi thì gửi lại cùng `attempt_id`, edge trả `IN_PROGRESS` thì hỏi lại, không tự mở | gửi lại cùng `attempt_id`, dừng ở PENDING và không mở cục bộ |
| P6 | Ghi journal trước, kiểm QR cục bộ, mở qua liên kết cục bộ | journal trước khi gọi edge, kiểm và mở cục bộ khi edge mất |
| P6 (khi có mạng lại) | Đẩy lô đúng thứ tự journal, chạy hai lần không đẩy trùng | đẩy đúng thứ tự, flush hai lần không trùng |

### 3.3 Kết quả kiểm thử

#### 3.3.1 Tổng hợp chạy kiểm thử

Chạy ngày 29/11/2026 trên Windows 11, Docker Desktop.

| Bộ kiểm thử | Kết quả |
|---|---|
| `./gradlew spotlessCheck build` (unit + kiến trúc, toàn repo) | 421 test, 0 lỗi, 4 bỏ qua có chủ ý |
| `./gradlew integrationTest` (Testcontainers PostgreSQL 16, RabbitMQ 3.13, Redis) | 78 test, 0 lỗi |
| web-portal: `npm test` (vitest) + lint + build | 78 test, 0 lỗi |
| employee-app: `npm test` | 10 test, 0 lỗi |
| 3 kịch bản demo tại cổng (online, offline, timeout) | đều "demo passed" |
| `scripts/demo/team-d-trial.ps1` (PostgreSQL + RabbitMQ thật) | 15/15 bước PASS |

Luồng xuyên suốt cổng → trung tâm: kịch bản online với attendance trên PostgreSQL + outbox → RabbitMQ, lượt quét của `nv001` xuất hiện trong báo cáo hiện diện, 4 lượt bị từ chối vào nhật ký kiểm toán, chuỗi băm hợp lệ, HR giả lập nhận đủ.

#### 3.3.2 Đối chiếu yêu cầu BTL1

| Mã | Yêu cầu (tóm tắt) | Kết quả | Bằng chứng |
|---|---|---|---|
| FR-22 | Danh sách có mặt/vắng mặt theo nhóm/ca, thời gian thực | Đạt một phần: theo nhà máy, chưa theo nhóm/ca, chưa có danh sách vắng | `ProjectionTest`, `PresencePersistenceIT`, `BearerTokenApiTest` (reporting) |
| FR-24 | Báo cáo theo ca/nhóm/nhà máy/kỳ | Đạt một phần: theo nhà máy và ngày | `ReportsAndDashboardTest`, `ReportsApiTest`, `InMemoryAttendanceReportQueryTest`, `JdbcAttendanceReportQueryIT` |
| FR-25 | Dashboard tổng quan theo nhà máy | Đạt: số liệu tổng hợp theo nhà máy, lưu lượng theo giờ | `ReportsAndDashboardTest`, `ReportsApiTest` |
| FR-26 | HR xử lý bản ghi thiếu/trùng/bất thường | Đạt một phần: màn hình bất thường, hiệu chỉnh/xác minh qua API của attendance | `hrAttendance.test.ts` |
| FR-27 | Tra cứu audit log | Đạt | `AuditTest`, `AuditStoreIT`, `BearerTokenApiTest` (audit-admin), `audit.test.ts` |
| FR-28 | Xuất báo cáo theo quyền, có ghi nhận | Đạt một phần: CSV báo cáo ghi log máy chủ, CSV audit ghi audit bền | `AuditCsvTest`, `ReportsApiTest`, `reports.test.ts` |
| FR-29 | Gửi chấm công sang HR theo kỳ | Đạt với HR giả lập: gửi từng lượt, chưa có lô chốt kỳ | `SyncAttendanceEventTest`, `HrRetryTest`, `HttpHrPayrollAdapterTest`, `HrAttendanceListenerIT`, `SyncLogPersistenceIT` |
| FR-30 | Giám sát đồng bộ, gửi lại, chặn trùng | Đạt | `ManualResendTest`, `HrRetryTest`, `BearerTokenApiTest` (hr-integration), `hrSync.test.ts` |
| NFR-01 | RBAC phía máy chủ, ghi nhận truy cập bị từ chối | Đạt | `BearerTokenApiTest` (reporting, hr-integration, audit-admin), `AuditTest` (`AUDIT_ACCESS_DENIED`), `ProjectionTest` (test phạm vi) |
| NFR-02 | Audit chỉ thêm, giữ 12 tháng, tra cứu ≤ 5 s | Đạt một phần: chỉ thêm và phát hiện sửa đổi đã chứng minh, 12 tháng và 5 s chưa đo | `AuditStoreIT`, `AuditTest` |
| NFR-03 | MFA, khóa tài khoản, hết phiên 15 phút | Đạt một phần: TOTP và khóa ở identity, chưa hết phiên khi không hoạt động | `auth.test.ts`, `TotpLoginApiTest` (identity) |
| NFR-05 (kiosk) | Chống dùng lại QR khi offline | Đạt | `KioskAppTest`, `QrTokenPolicyContractTest` |
| NFR-07 / AC-03 | Không mất, không trùng khi nhận sự kiện | Đạt | `PresencePersistenceIT`, `AttendanceEventListenerIT`, `AuditEventListenerIT`, `ProjectionTest` |
| NFR-08 / AC-07 | Dữ liệu tới HR trước 12:00 ngày 1 | Đạt một phần: cảnh báo 08:00/12:00 và đếm ngược trên portal, chưa có lô chốt kỳ | `PayrollDeadlineTest`, `SyncAttendanceEventTest`, `SyncLogPersistenceIT` |
| NFR-09 | Kiosk offline không mất lượt, không mở trùng | Đạt | `KioskAppTest`, demo offline |
| AC-05 | Audit toàn vẹn | Đạt | `AuditStoreIT` (sửa bản ghi sau lưng service bị phát hiện), endpoint kiểm chuỗi |
| AC-02 | HR lỗi không chặn chấm công, broker lỗi không mất dữ liệu | Đạt ở mức test | `HrAttendanceListenerIT` (DLQ), outbox |

#### 3.3.3 Hạn chế còn lại

- Chưa làm: FR-21 (tra cứu lịch sử từng nhân viên), FR-23 và phần nhóm/ca của FR-22, FR-24 vì hệ thống chưa có dữ liệu lịch ca, NFR-04 và NFR-10 (TLS/AES-256, sao lưu) vì ngoài phạm vi chạy local.
- Cảnh báo hạn chót đồng bộ mới chỉ ghi log, chưa gửi đi.
- identity chưa có tài khoản `SECURITY_GUARD`, trang bảo vệ dùng thanh dev ở profile local.
- Luồng xuyên suốt mới chạy với gate-station, user-qr, identity ở profile `local` (bộ nhớ, không Redis), attendance và ba service trung tâm chạy trên PostgreSQL, RabbitMQ thật.
