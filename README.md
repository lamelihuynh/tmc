# Hệ thống kiểm soát ra vào và chấm công nhân viên bằng mã QR

<p align="center">
  <a href="https://drive.google.com/drive/folders/1ZHkMx0XN95TR92geBVXHeqvebYTwyxQj?usp=sharing">
    <img src="https://img.shields.io/badge/%E2%96%B6%20Video%20thuy%E1%BA%BFt%20tr%C3%ACnh%20v%C3%A0%20demo-Google%20Drive-1a73e8?style=for-the-badge&logo=googledrive&logoColor=white" alt="Video thuyết trình và demo trên Google Drive">
  </a>
</p>

<p align="center">
  <b>🎬 Video thuyết trình và demo dự án:</b>
  <a href="https://drive.google.com/drive/folders/1ZHkMx0XN95TR92geBVXHeqvebYTwyxQj?usp=sharing">mở thư mục Google Drive</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Java-21-ED8B00?style=flat-square&logo=openjdk&logoColor=white" alt="Java 21">
  <img src="https://img.shields.io/badge/Spring%20Boot-3.3-6DB33F?style=flat-square&logo=springboot&logoColor=white" alt="Spring Boot 3.3">
  <img src="https://img.shields.io/badge/Gradle-Kotlin%20DSL-02303A?style=flat-square&logo=gradle&logoColor=white" alt="Gradle">
  <img src="https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL 16">
  <img src="https://img.shields.io/badge/Redis-7-DC382D?style=flat-square&logo=redis&logoColor=white" alt="Redis 7">
  <img src="https://img.shields.io/badge/RabbitMQ-3.13-FF6600?style=flat-square&logo=rabbitmq&logoColor=white" alt="RabbitMQ 3.13">
  <img src="https://img.shields.io/badge/Flyway-migration-CC0200?style=flat-square&logo=flyway&logoColor=white" alt="Flyway">
  <br>
  <img src="https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 18">
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Vite-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite">
  <img src="https://img.shields.io/badge/JWT-ES256-000000?style=flat-square&logo=jsonwebtokens&logoColor=white" alt="JWT ES256">
  <img src="https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker Compose">
  <img src="https://img.shields.io/badge/Testcontainers-test-2E7D32?style=flat-square" alt="Testcontainers">
  <img src="https://img.shields.io/badge/ArchUnit-test-7B1FA2?style=flat-square" alt="ArchUnit">
</p>

Bài tập lớn 2 môn Kiến trúc phần mềm: thiết kế kiến trúc, áp dụng SOLID và hiện thực hệ thống cho công ty TMC Manufacturing (hai nhà máy Bình Dương và Long An, khoảng 1.400 nhân viên).

## Hệ thống làm gì

1. Nhân viên mở app trên điện thoại, app hiện **mã QR đổi liên tục**. Mỗi mã chỉ sống 30 giây, dùng được một lần và không chứa thông tin cá nhân.
2. Nhân viên đưa mã vào đầu quét ở cổng. Hệ thống kiểm tra mã, **mở cổng xoay** và **ghi một lượt chấm công**, tất cả trong dưới 2 giây.
3. Lượt chấm công được chuyển sang báo cáo, nhật ký kiểm toán và hệ thống **HR/Payroll** để tính lương trước 12:00 ngày 1 hằng tháng.

Đề bài nêu thêm hai tình huống khó mà hệ thống phải xử lý được:

| Tình huống | Cách hệ thống xử lý |
| --- | --- |
| **Mã QR bị chụp lại** và gửi cho người khác quét hộ | Mã ký bằng khóa riêng nằm trên điện thoại, sống 30 giây và chỉ dùng một lần. Mã chụp lại sẽ bị từ chối. |
| **Mất mạng giữa chừng** khi đang quét | Kiosk tự kiểm tra mã bằng khóa đã tải sẵn, ghi vào nhật ký và gửi bù khi có mạng lại. Cổng không bao giờ mở hai lần, lượt chấm công không bị mất hay ghi trùng. |

## Kiến trúc

```mermaid
flowchart LR
  phone([Điện thoại<br/>QR 30 giây]) --> kiosk[Kiosk ở cổng<br/>chạy được khi mất mạng]
  kiosk --> gate[gate-station<br/>điều phối lượt quét]
  gate --> qr[user-qr<br/>kiểm tra mã QR]
  gate --> att[attendance<br/>ghi chấm công]
  gate --> turn[Cổng xoay]
  att -- sự kiện --> mq[[RabbitMQ]]
  mq --> rep[reporting<br/>báo cáo, cảnh báo]
  mq --> hr[hr-integration] --> hrp[HR/Payroll]
  mq --> aud[audit-admin<br/>nhật ký kiểm toán]
```

- **Tại nhà máy:** luồng quét QR chạy trực tiếp tại chỗ để cổng mở nhanh và vẫn chạy được khi mất mạng.
- **Tại trung tâm:** báo cáo, đồng bộ HR và kiểm toán nhận sự kiện qua RabbitMQ, không làm chậm việc mở cổng.
- **Kiểu kiến trúc:** microservices kết hợp hướng sự kiện. Mỗi service tách lõi nghiệp vụ khỏi cơ sở dữ liệu và giao tiếp bên ngoài theo kiến trúc lục giác.
- **Đăng nhập:** dùng JWT (ES256), phân quyền theo vai trò và theo nhà máy.

## Giao diện

### App nhân viên

| Đăng nhập | Đăng ký thiết bị | Mã QR động | Cổng mở |
| :---: | :---: | :---: | :---: |
| <img src="docs/screenshots/01-dang-nhap.png" width="190" alt="Đăng nhập"> | <img src="docs/screenshots/02-dang-ky-thiet-bi.png" width="190" alt="Đăng ký thiết bị"> | <img src="docs/screenshots/03-ma-qr.png" width="190" alt="Mã QR"> | <img src="docs/screenshots/04-cong-mo.png" width="190" alt="Cổng mở"> |

| Dùng lại mã đã quét: bị từ chối | Mã QR chứa họ tên: bị từ chối |
| :---: | :---: |
| <img src="docs/screenshots/05-dung-lai-bi-tu-choi.png" width="190" alt="Dùng lại mã bị từ chối"> | <img src="docs/screenshots/06-qr-chua-ten-bi-tu-choi.png" width="190" alt="Mã chứa tên bị từ chối"> |

### Trang quản lý (web portal)

| Vai trò | Màn hình |
| --- | --- |
| **Quản đốc:** xem ai đang ở trong nhà máy, cảnh báo gian lận, báo cáo chấm công | <img src="docs/screenshots/10-quan-doc-hien-dien.png" width="520" alt="Quản đốc xem hiện diện"> |
| **HR:** theo dõi công đã gửi sang HR/Payroll và các lượt bất thường cần xem lại | <img src="docs/screenshots/11-hr-dong-bo.png" width="520" alt="Theo dõi đồng bộ HR"> |
| **Bảo vệ:** mở cổng thủ công, bắt buộc ghi lý do | <img src="docs/screenshots/09-bao-ve-mo-cong-thu-cong.png" width="520" alt="Bảo vệ mở cổng thủ công"> |

Ngoài ra còn trang kiosk ở cổng, nhật ký kiểm toán cho quản trị viên (chỉ thêm được, không sửa hay xóa được) và dashboard số liệu tổng hợp cho lãnh đạo.

## Chạy thử

Cần JDK 21, Node 20 và Docker (hoặc Colima kèm Docker CLI trên macOS).

```bash
bash scripts/demo/start-demo.sh --clean   # macOS, Linux
pwsh scripts/demo/start-demo.ps1 -Clean   # Windows
```

Lệnh trên build mã nguồn, bật cơ sở dữ liệu, 8 service và 2 ứng dụng web. Xong thì mở:

| Ứng dụng | Địa chỉ | Tài khoản mẫu (mật khẩu `dev-only-change-me`) |
| --- | --- | --- |
| App nhân viên | http://localhost:5174 | `nv001` đến `nv005` |
| Trang quản lý | http://localhost:5173 | `supervisor1`, `hr1`, `admin1`, `exec1` |

`hr1` và `admin1` cần thêm mã xác thực hai lớp, lấy bằng `node scripts/demo/totp.mjs hr1`. Hướng dẫn chi tiết cho macOS: [DEMO-MACOS.md](DEMO-MACOS.md).

**Chạy nhanh không cần Docker**, chỉ phần quét QR tại cổng:

```bash
make build && make local-up
make demo-online                          # quét thành công, mã dùng lại và mã giả bị từ chối
make local-restart && make demo-offline   # kiosk mất mạng vẫn mở cổng, gửi bù khi có mạng
make local-restart && make demo-timeout   # cổng trả lời chậm: không mở hai lần, tự đối soát sau
make local-down
```

## Cấu trúc mã nguồn

| Thư mục | Nội dung |
| --- | --- |
| `services/gate-station` | Điều phối lượt quét, chính sách ra vào, chống quẹt hộ (anti-passback), mở cổng thủ công |
| `services/attendance` | Ghi chấm công, xử lý lượt quét offline, đối soát khi mất mạng |
| `services/user-qr` | Kiểm tra mã QR, đăng ký và thu hồi thiết bị |
| `services/identity` | Tài khoản, xác thực hai lớp, cấp JWT |
| `services/reporting` | Báo cáo, ai đang ở trong nhà máy, cảnh báo gian lận |
| `services/hr-integration` | Gửi công sang HR/Payroll, không gửi trùng |
| `services/audit-admin` | Nhật ký kiểm toán có chuỗi băm chống sửa |
| `apps/employee-app` | App nhân viên và trang kiosk (React) |
| `apps/web-portal` | Trang quản lý cho quản đốc, HR, quản trị, lãnh đạo, bảo vệ (React) |
| `simulators/` | Cổng xoay, điện thoại và kiosk giả lập để kiểm thử |
| `platform/` | Thư viện dùng chung, không chứa nghiệp vụ |

## Tài liệu

| Nội dung | Đường dẫn |
| --- | --- |
| Các quyết định kiến trúc (ADR) | [docs/adr/](docs/adr/ADR-00-index.md) |
| Sơ đồ kiến trúc chi tiết | [docs/architecture/c4-edge.md](docs/architecture/c4-edge.md) |
| Áp dụng SOLID trong mã nguồn | [docs/architecture/solid-map.md](docs/architecture/solid-map.md) |
| Máy trạng thái của một lượt quét | [docs/architecture/state-machine.md](docs/architecture/state-machine.md) |
| Hợp đồng API và sự kiện | [docs/api/](docs/api/README.md) |
| Các kịch bản demo | [docs/runbook/demo-scenarios.md](docs/runbook/demo-scenarios.md) |
| Báo cáo bài tập lớn 1 và đề bài | [docs/document.md](docs/document.md), [docs/SA_CC_hk261_Assignment_M2.pdf](docs/SA_CC_hk261_Assignment_M2.pdf) |
