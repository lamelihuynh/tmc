# Quay video demo trên macOS (Colima + Docker CLI)

Gói này có đủ mọi thứ để quay video:

| Thứ cần | Ở đâu |
| --- | --- |
| Kịch bản quay (lời đọc + thao tác từng bước) | `docs/demo/kich-ban-video.md` |
| Bộ slide phần 1 | Link trong `docs/demo/slides.md` |
| Phần mềm | Toàn bộ mã nguồn trong thư mục này |
| Script bật hệ thống | `scripts/demo/start-demo.sh` |
| Script phụ | `scripts/demo/totp.mjs` (mã 6 số), `scripts/demo/seed-fraud.mjs` (tạo cảnh báo gian lận), `scripts/demo/offline.sh`, `scripts/demo/timeout.sh` |

## 1. Cài đặt một lần

Cần Homebrew (<https://brew.sh>). Mở Terminal và chạy:

```bash
brew install colima docker docker-compose openjdk@21 node
```

Cho lệnh `docker compose` nhận plugin compose:

```bash
mkdir -p ~/.docker/cli-plugins
ln -sfn "$(brew --prefix)/opt/docker-compose/bin/docker-compose" ~/.docker/cli-plugins/docker-compose
docker compose version
```

Bật máy ảo Docker của Colima (mỗi lần khởi động lại máy Mac thì chạy lại lệnh này):

```bash
colima start --cpu 4 --memory 6
```

Kiểm tra: `node --version` phải từ v20 trở lên.

## 2. Giải nén

**Giải nén trong thư mục home** (ví dụ `~/tmc`). Colima chỉ chia sẻ thư mục home vào máy ảo, nên đặt ở `/tmp` hay ổ ngoài thì database không khởi tạo được.

```bash
cd ~
tar -xzf tmc-demo.tar.gz
cd tmc
```

## 3. Bật hệ thống

```bash
bash scripts/demo/start-demo.sh --clean
```

- Lần đầu mất khoảng 5 đến 10 phút: Gradle tải thư viện và build, npm cài gói cho hai app web, Docker tải image PostgreSQL, Redis, RabbitMQ. Cần mạng Internet.
- `--clean` xóa dữ liệu thử cũ để màn hình demo gọn. Các lần sau muốn giữ dữ liệu thì bỏ `--clean`.
- Chờ tới dòng `Ready.` là xong. Log nằm ở `.local/demo-*.log`.

Tắt sau khi quay:

```bash
bash scripts/demo/start-demo.sh --stop
colima stop
```

Sau đó làm tiếp phần "Chuẩn bị trước khi quay" trong `docs/demo/kich-ban-video.md`.

## 4. Khi gặp lỗi

| Lỗi | Cách sửa |
| --- | --- |
| `Docker is not running` | `colima start --cpu 4 --memory 6` |
| `docker compose not found` | Làm lại bước tạo symlink plugin ở mục 1 |
| `Java 21 not found` | `brew install openjdk@21` |
| Cổng 5432, 5433, 6379 hoặc 5672 đã bị chiếm | Một PostgreSQL, Redis hay RabbitMQ khác đang chạy trên Mac (ví dụ Postgres.app). Tắt nó rồi chạy lại |
| Một service không lên | Xem `.local/demo-<tên>.log` hoặc `.local/<tên>.log` |
| `permission denied` khi chạy script | `chmod +x gradlew scripts/dev/*.sh scripts/demo/*.sh` |
