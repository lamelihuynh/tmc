# Kịch bản video demo (khoảng 10 phút)

| Phần | Thời lượng | Nội dung |
| --- | --- | --- |
| 1. Giới thiệu | 3 phút 30 | Trình chiếu 7 slide, đọc lời thoại bên dưới (cũng nằm trong phần ghi chú của từng slide) |
| 2. Demo | 6 phút 30 | Chạy phần mềm thật, làm đúng thứ tự 9 bước bên dưới |

Mỗi bước demo có: **Làm** (bấm gì, gõ gì), **Nói** (đọc nguyên văn), **Trên màn hình** (kết quả phải thấy) và **Đáp ứng** (yêu cầu nào của đề bài).

---

## 0. Chuẩn bị trước khi quay (không quay đoạn này)

Làm trước khoảng 15 phút. Các lệnh dưới đây chạy trong Terminal của macOS, tại thư mục `tmc` (cài đặt lần đầu: xem `DEMO-MACOS.md`). Trên Windows thay bước 2 bằng `pwsh scripts/demo/start-demo.ps1 -Clean`, các lệnh còn lại chạy trong Git Bash.

1. Bật Colima: `colima start --cpu 4 --memory 6`.
2. Bật toàn bộ hệ thống:

   ```bash
   bash scripts/demo/start-demo.sh --clean
   ```

   `--clean` xóa dữ liệu thử cũ trong Docker của dự án để màn hình demo gọn, dễ nhìn. Chờ tới dòng `Ready.` (lần đầu mất vài phút vì phải build). Lệnh này bật đủ PostgreSQL, Redis, RabbitMQ, 8 service, app nhân viên (cổng 5174) và web portal (cổng 5173).
3. Tạo sẵn tình huống gian lận cho bước 6:

   ```bash
   node scripts/demo/seed-fraud.mjs
   ```

4. Chạy trước một lần (không quay):

   ```bash
   bash scripts/demo/offline.sh
   ```

   Lần chạy này làm nhân viên mẫu nv004 được tính là đang ở trong nhà máy. Nhờ vậy lần chạy lại khi quay ở bước 5 sẽ tạo ra một lượt bất thường để HR xem ở bước 7.
5. Mở sẵn các tab Chrome, theo thứ tự:
   - Tab 1: bộ slide (link trong `docs/demo/slides.md`), bật chế độ trình chiếu.
   - Tab 2: <http://localhost:5174> (app nhân viên). Bấm Cmd+Option+I, rồi Cmd+Shift+M để màn hình có khổ điện thoại.
   - Tab 3: <http://localhost:5174/kiosk> (máy quét tại cổng).
   - Tab 4: <http://localhost:5173> (web portal).
6. Mở thêm một cửa sổ Terminal tại thư mục `tmc` cho bước 1, 5, 7, 8. Phóng chữ Terminal (Cmd+=) và trình duyệt lên 125% cho dễ đọc.
7. Mật khẩu mọi tài khoản: `dev-only-change-me`.

Quay xong, tắt bằng `bash scripts/demo/start-demo.sh --stop`. Muốn quay lại từ đầu: chạy lại các bước 2, 3, 4 ở trên.

---

## Phần 1. Giới thiệu (0:00 đến 3:30)

Đọc theo từng slide. Lời thoại giống phần ghi chú trong bộ slide.

**Slide 1, trang bìa (15 giây).** Chào thầy. Nhóm em xin trình bày bài tập lớn 2: hiện thực hệ thống kiểm soát ra vào và chấm công nhân viên bằng mã QR. Bên phải là màn hình thật của ứng dụng: nhân viên chỉ cần mở điện thoại là có mã QR để quét ở cổng. Video gồm hai phần: khoảng 3 phút giới thiệu hệ thống và kiến trúc, sau đó em demo trực tiếp trên phần mềm đang chạy.

**Slide 2, bài toán (30 giây).** Bài toán là chấm công cho khoảng 1.400 nhân viên ở hai nhà máy, Bình Dương và Long An. Nhân viên không dùng thẻ mà dùng điện thoại. Ba màn hình bên trái là cách dùng: điện thoại hiện mã QR, đưa vào máy quét ở cổng thì cổng mở; còn nếu ai đó chụp màn hình mã này rồi đem đi quét lại thì bị từ chối. Bên phải là những gì đề bài yêu cầu: mở cổng dưới 2 giây, chặn mã chụp lại, mất mạng vẫn mở được cổng, không mất và không trùng lượt chấm công, gửi dữ liệu cho phòng nhân sự trước 12 giờ trưa ngày 1, và nhật ký kiểm toán không ai sửa được.

**Slide 3, kiến trúc tổng thể (40 giây).** Đây là sơ đồ kiến trúc tổng thể. Hệ thống chia thành nhiều service nhỏ, đặt ở hai nơi. Khung bên trái là phần đặt tại mỗi nhà máy: kiosk để quét mã, gate-station quyết định có mở cổng hay không, attendance lưu lượt chấm công, và cổng xoay. Mọi thứ cần để mở cổng đều nằm ở đây, nên nếu đường mạng về trụ sở bị đứt thì nhân viên vẫn ra vào bình thường. Khung bên phải là phần đặt tại trụ sở: identity lo đăng nhập, user-qr quản lý mã QR và điện thoại của nhân viên, reporting làm báo cáo, hr-integration gửi dữ liệu sang phần mềm lương, audit-admin giữ nhật ký kiểm toán. Ở giữa là RabbitMQ, một hàng đợi tin nhắn chuyển dữ liệu từ nhà máy lên trụ sở. Mỗi service có database riêng.

**Slide 4, một lượt quét (40 giây).** Để dễ hình dung, em đi theo một lượt quét. Hàng trên là phần phải xong ngay, dưới 2 giây. Bước 1, điện thoại tự tạo mã QR và ký bằng khóa riêng nằm trong máy, mã chỉ sống 30 giây. Bước 2, kiosk đọc mã, ghi lại vào nhật ký của nó trước rồi mới gửi đi. Bước 3, gate-station kiểm tra mã có đúng của điện thoại đã đăng ký không, nhân viên có quyền vào nhà máy này không. Bước 4, nếu hợp lệ thì gửi đúng một lệnh mở cho cổng xoay. Hàng dưới chạy ngầm, nhân viên không phải chờ: attendance lưu lượt quét cùng một bản tin sự kiện trong cùng một giao dịch, RabbitMQ chuyển bản tin lên trụ sở để làm báo cáo, gửi cho phòng nhân sự và ghi kiểm toán. Trụ sở có chậm hay lỗi thì cổng ở nhà máy vẫn chạy.

**Slide 5, tình huống khó (45 giây).** Slide này gom những tình huống khó nhất, bên trái là tình huống, bên phải là cách xử lý. Một, có người chụp màn hình mã QR gửi cho bạn quẹt hộ: mã chỉ sống 30 giây và quét một lần là hết, nên ảnh chụp vô dụng. Hai, mạng ở nhà máy bị đứt: kiosk tự kiểm mã, mở cổng, ghi lại, có mạng thì gửi bù. Ba, cổng đã mở nhưng không kịp báo lại: hệ thống không mở lần nữa mà đi hỏi lại trạng thái cổng. Mỗi lượt quét mang một mã riêng nên gửi lại bao nhiêu lần cũng chỉ tính một lượt. Bốn, có người sửa nhật ký kiểm toán: database chặn sửa và xóa, mỗi dòng mang mã băm của dòng trước giống một chuỗi, sửa một dòng là bị phát hiện.

**Slide 6, công nghệ và kiểm thử (25 giây).** Giao diện viết bằng React và TypeScript, các service viết bằng Java 21 và Spring Boot, RabbitMQ để truyền tin, dữ liệu lưu trong PostgreSQL, Redis giữ danh sách mã đã dùng, kiosk có SQLite riêng để chạy khi mất mạng. Nhóm có 421 test đơn vị và kiến trúc, 78 test tích hợp chạy trên PostgreSQL và RabbitMQ thật, 88 test giao diện. Mỗi lần đẩy code lên GitHub, hệ thống tự chạy 5 bước kiểm tra.

**Slide 7, phân công (15 giây).** Nhóm chia làm bốn cặp: Vân và Thư làm phần kiểm soát cổng, Nhân và Khoa làm phần chấm công, Nhi và Chương làm mã QR và đăng nhập, Linh và Bảo làm kiosk, các dịch vụ ở trụ sở, web portal và phần kiến trúc chung. Sau đây em xin demo trên phần mềm đang chạy.

---

## Phần 2. Demo (3:30 đến 10:00)

### Bước 1. Hệ thống đang chạy (20 giây)

**Làm:** sang Terminal, chạy `bash scripts/dev/local-stack.sh status`.

**Nói:** Hệ thống đã được bật sẵn bằng một lệnh. Phía nhà máy có cổng xoay giả lập, gate-station, attendance; phía trụ sở có identity, user-qr, cùng reporting, hr-integration, audit-admin chạy riêng, và PostgreSQL, Redis, RabbitMQ chạy trong Docker. Cổng xoay là phần mềm giả lập vì nhóm không có cổng thật.

**Trên màn hình:** các dòng `up`.

### Bước 2. Nhân viên lấy mã QR (1 phút)

**Làm:** tab 2 (app nhân viên). Đăng nhập `nv001`. Bấm **Tạo khóa và đăng ký**. Chỉ vào dòng "Còn … giây".

**Nói:** Đây là ứng dụng của nhân viên. Em đăng nhập bằng tài khoản nv001. Lần đầu dùng, điện thoại tạo một cặp khóa: khóa riêng nằm luôn trong trình duyệt, không gửi đi đâu, chỉ khóa công khai được gửi lên server. Từ giờ điện thoại tự tạo mã QR và ký bằng khóa riêng đó. Thầy để ý đồng hồ: mã chỉ sống 30 giây, cứ 20 giây đổi mã mới, kể cả khi điện thoại mất mạng.

**Trên màn hình:** mã QR, dòng "Còn 30 giây" đếm ngược.

**Đáp ứng:** FR-04 (mỗi nhân viên một thiết bị), FR-05, FR-07, FR-19 (QR động), ADR-12.

### Bước 3. Quét ở cổng, cổng mở (40 giây)

Bước 3 và bước 4 dùng **cùng một mã**, nên làm liền nhau, trong vòng 30 giây.

**Làm:** trong app, ở **Chế độ kiểm thử**, bấm **Ảnh chụp màn hình** (mã đứng yên như ảnh chụp). Kéo xuống, bấm **Sao chép token**. Sang tab 3 (kiosk), chọn cổng **BD-GATE-03**, mở **Không có camera? Dán token**, dán, bấm **Gửi như một lượt quét**.

**Nói:** Đây là màn hình máy quét đặt tại cổng. Máy tính không có camera nên em dán mã thay cho việc đưa điện thoại vào camera, phần xử lý phía sau giống hệt. Kiosk gửi mã lên gate-station, gate-station hỏi user-qr mã có đúng chữ ký của điện thoại đã đăng ký không, kiểm tra nv001 có quyền vào nhà máy Bình Dương không, rồi ra lệnh mở cổng. Kết quả: cổng mở, chiều vào.

**Trên màn hình:** **CỔNG MỞ**, chiều vào. (Nếu ra "chiều ra": nv001 đang được tính là ở trong, xem mục sự cố.)

**Đáp ứng:** FR-17 (quét QR mở cổng), NFR-06 (phản hồi dưới 2 giây).

### Bước 4. Thử gian lận (1 phút)

**Làm:** quay lại tab 2, chọn cổng **BD-GATE-03**, bấm **Gửi tới cổng** (vẫn đang ở chế độ Ảnh chụp màn hình). Sau đó bấm **QR chứa họ tên**, rồi **Gửi tới cổng**. Cuối cùng bấm **Bình thường** để app quay về mã thật.

**Nói:** Giờ em thử gian lận. Mã đang hiển thị chính là mã vừa quét ở cổng, giống như ai đó chụp lại rồi gửi cho bạn quẹt hộ. Hệ thống từ chối vì mã này đã được dùng rồi. Tiếp theo là kiểu QR tĩnh có in họ tên như thiết kế cũ: hệ thống cũng từ chối, vì mã không đúng định dạng và chứa thông tin cá nhân không được phép.

**Trên màn hình:** **TỪ CHỐI**, "Mã QR này đã được dùng" (`QR_ALREADY_USED`). Lần hai: **TỪ CHỐI**, `MALFORMED_TOKEN`.

**Đáp ứng:** NFR-05 (chống giả mạo, dùng lại), NFR-04 (mã không mang dữ liệu cá nhân), tình huống I-2 của đề bài.

### Bước 5. Mất mạng và cổng trả lời trễ (1 phút 30)

**Làm:** sang Terminal, chạy `bash scripts/demo/offline.sh`. Xong thì chạy `bash scripts/demo/timeout.sh`.

**Nói (khi chạy offline.sh):** Kịch bản này giả lập mạng ở nhà máy bị đứt. Kiosk không gọi được gate-station nên tự kiểm mã bằng khóa đã đồng bộ từ trước, mở cổng và ghi vào nhật ký. Quét lại cùng mã thì kiosk tự chặn. Khi có mạng lại, kiosk gửi bù hai dòng nhật ký đúng thứ tự, gửi bù lần nữa thì không gửi trùng. Dòng đầu bị đánh dấu ANOMALY: nhân viên này đã được tính là ở trong nhà máy rồi, quét vào lần nữa là quét lặp, nên attendance vẫn nhận nhưng đưa vào hàng đợi cho HR kiểm tra. Lát nữa thầy sẽ thấy dòng này ở trang của HR.

**Trên màn hình:** `ALLOWED … mode=OFFLINE`, `[LOCAL GATE LINK] OPEN`, `QR_ALREADY_USED`, `handedOver=2`, rồi `handedOver=0`, dòng cuối `offline demo passed`.

**Nói (khi chạy timeout.sh):** Kịch bản này nguy hiểm nhất: cổng đã mở nhưng trả lời quá chậm, hệ thống không biết cổng có mở hay chưa. Gate-station không gửi lệnh mở lần hai mà để lượt quét ở trạng thái chờ. Sau đó hệ thống tự hỏi lại trạng thái cổng và chốt lượt quét. Số lần cổng mở chỉ tăng đúng 1.

**Trên màn hình:** `PENDING`, rồi `COMMITTED`, `unlocks now` tăng đúng 1, dòng cuối `timeout demo passed`.

**Đáp ứng:** NFR-09 (mất mạng không mất lượt), ADR-11 (không mất, không trùng khi đứt giữa chừng).

### Bước 6. Quản đốc xem ai đang trong nhà máy (1 phút)

**Làm:** tab 4 (portal), đăng nhập `supervisor1`. Bấm menu **Quản lý: hiện diện**, chọn nhà máy **BD**, bấm **Tải**. Sau đó bấm **Báo cáo chấm công**, bấm **Xem báo cáo**, rồi **Xuất CSV**.

**Nói:** Đây là web portal cho nhân sự. Em đăng nhập bằng tài khoản quản đốc nhà máy Bình Dương. Nhân viên hiện bằng mã định danh chứ không hiện họ tên, để bảo vệ dữ liệu cá nhân; mã kết thúc bằng 0001 là nv001 vừa quét ở bước 3. Lượt quét đó đã đi qua RabbitMQ lên trụ sở nên thấy ở đây. Bảng cảnh báo bên dưới bắt được một nhân viên quét vào ở Bình Dương rồi 10 phút sau quét vào ở Long An, hai nhà máy cách nhau mấy chục cây số nên không thể là thật. Trang báo cáo cho số người có mặt và số lượt vào ra theo ngày, xuất được ra file CSV.

**Trên màn hình:** danh sách "Đang có mặt" có mã kết thúc 0001, bảng "Cảnh báo gian lận" có dòng `IMPOSSIBLE_TRAVEL` BD → LA, bảng báo cáo theo ngày, file CSV tải về.

**Đáp ứng:** FR-22 (danh sách có mặt), FR-24, FR-25 (báo cáo), FR-28 (xuất báo cáo), cảnh báo gian lận.

### Bước 7. HR xem đồng bộ và bất thường (1 phút)

**Làm:** đăng xuất, đăng nhập `hr1`. Khi portal hỏi mã 6 số, chạy trong Terminal `node scripts/demo/totp.mjs hr1` và nhập mã in ra. Bấm menu **HR: đồng bộ**, ở ô trạng thái chọn **Đã đồng bộ (SYNCED)**, bấm **Tải**. Sau đó bấm **HR: bất thường**, bấm **Tải**.

**Nói:** Tài khoản nhân sự có quyền cao nên phải nhập thêm mã 6 số, giống ứng dụng Google Authenticator. Trang đồng bộ cho thấy từng lượt chấm công đã được gửi sang phần mềm lương, trạng thái đã đồng bộ, phía trên có đồng hồ đếm ngược tới hạn 12 giờ trưa ngày 1. Nếu phần mềm lương lỗi, dòng đó chuyển sang chờ gửi lại và hệ thống tự gửi lại, không gửi trùng. Trang bất thường là chỗ HR xử lý những lượt có vấn đề, ở đây có dòng quét lặp khi mất mạng vừa tạo ở bước 5.

**Trên màn hình:** ô nhập mã 6 số, bảng có cột "Đã đồng bộ", banner hạn chót; trang bất thường có dòng `ANTI_PASSBACK_OFFLINE`.

**Đáp ứng:** NFR-03 (xác thực hai lớp), FR-29, FR-30 (gửi HR, giám sát, gửi lại), NFR-08 (hạn 12:00 ngày 1), FR-26 (HR xử lý bất thường).

### Bước 8. Admin kiểm tra nhật ký kiểm toán (45 giây)

**Làm:** đăng xuất, đăng nhập `admin1`, lấy mã bằng `node scripts/demo/totp.mjs admin1`. Bấm menu **Admin: kiểm toán**, bấm **Tìm**, rồi bấm **Kiểm tra chuỗi băm**.

**Nói:** Mọi việc quan trọng đều được ghi vào nhật ký kiểm toán. Thầy thấy các lượt bị từ chối lúc nãy: mã đã dùng, mã sai định dạng, quét lặp khi mất mạng. Database không cho sửa hay xóa dòng nào. Em bấm kiểm tra chuỗi băm: hệ thống tính lại mã băm của từng dòng, kết quả là nhật ký còn nguyên vẹn.

**Trên màn hình:** các dòng `ACCESS_DENIED` với `QR_ALREADY_USED`, `MALFORMED_TOKEN`; dòng "Nguyên vẹn – đã kiểm … bản ghi".

**Đáp ứng:** FR-27 (tra cứu nhật ký), NFR-02, AC-05 (kiểm toán toàn vẹn).

### Bước 9. Phân quyền và kết thúc (30 giây)

**Làm:** đăng xuất, đăng nhập lại `supervisor1`. Bấm menu **Admin: kiểm toán**, bấm **Tìm**.

**Nói:** Cuối cùng là phân quyền. Quản đốc cố tra nhật ký kiểm toán của admin thì bị từ chối, vì quyền được kiểm tra ở server chứ không chỉ ẩn nút trên giao diện. Phần demo của nhóm em đến đây là hết. Mã nguồn ở github.com/lamelihuynh/tmc. Em cảm ơn thầy đã xem.

**Trên màn hình:** "Bạn không có quyền thực hiện thao tác này (HTTP 403)".

**Đáp ứng:** NFR-01 (phân quyền phía máy chủ).

---

## Nếu có sự cố khi quay

| Sự cố | Cách xử lý |
| --- | --- |
| Kiosk báo **CỔNG MỞ, chiều ra** ở bước 3 | nv001 đang được tính là ở trong. Bấm **Bình thường**, sao chép mã mới, quét lại ở BD-GATE-03 là ra chiều vào, rồi làm lại bước 3, 4. |
| Bước 4 báo `QR_EXPIRED` thay vì `QR_ALREADY_USED` | Quá 30 giây giữa bước 3 và 4. Vẫn là bị từ chối, nói: "mã đã hết hạn nên cũng bị từ chối". Muốn đúng `QR_ALREADY_USED` thì làm lại nhanh hơn. |
| App báo `DEVICE_UNKNOWN` | Server vừa khởi động lại nên quên điện thoại. Bấm **Đăng ký lại thiết bị**. |
| Mã 6 số bị từ chối | Mã đổi mỗi 30 giây. Chạy lại `totp.mjs` và nhập ngay. |
| `offline.sh` hoặc `timeout.sh` báo FAIL | Làm lại phần chuẩn bị (bước 2, 3, 4) rồi quay lại. |
| Portal không thấy lượt quét mới | Chờ vài giây rồi bấm **Tải** lại: dữ liệu đi qua RabbitMQ nên trễ một chút. |
