# Dishwash Fairness App

Ung dung quan ly cong viec bep va phan cong rua bat cong bang theo diem.

## Cong nghe

- Node.js + Express + EJS (server-side HTML)
- MySQL
- Docker + Docker Compose

## Tinh nang chinh

- Quan ly user: them, sua, xoa (xoa mem neu da co du lieu lien quan)
- Nhap thong tin ngay:
  - Chon nguoi nau an
  - Chon nguoi nau com
  - Chon danh sach nguoi vang mat
  - He thong tu chon nguoi rua bat theo rule score thap nhat, hoa diem random
- Nhap bu ngay truoc khi quen nhap
- Lich su va audit log cho moi thao tac tao/sua/xoa
- Rule sua/xoa:
  - Chi cho phep sua/xoa cac ban ghi cua ngay hien tai
  - Ngay cu chi cho phep them moi neu ngay do chua co du lieu
- Thong ke:
  - Ngay nao ai lam gi
  - Tong diem tung nguoi
  - So lan theo tung hanh dong
- Chinh sua trong so diem (COOKING/RICE/DISHWASH)
- Phan quyen:
  - Admin: toan quyen quan ly
  - Nguoi thuong: chi xem thong ke

## Rule chon nguoi rua bat

1. Lay danh sach user hoat dong va khong vang mat trong ngay.
2. Loai nguoi vua rua bat gan nhat (neu viec loai khong lam rong tap ung vien).
3. Tim score thap nhat.
4. Neu nhieu nguoi cung score thap nhat thi random.
5. Ghi log DISHWASH va cong diem theo trong so.

## Chay local (khong Docker)

1. Tao file env tu mau:

```bash
cp .env.example .env
```

2. Cai package:

```bash
npm install
```

3. Dam bao MySQL dang chay va da tao DB theo bien `DB_NAME`.
4. Chay app:

```bash
npm start
```

App mac dinh: http://localhost:3000

Tai khoan admin mac dinh:
- username: admin
- password: admin123

## Chay bang Docker

```bash
docker compose up -d --build
```

- Web: http://localhost:3000
- MySQL host tu may local: localhost:3307

## Cac trang

- `/stats`: thong ke (public)
- `/login`: dang nhap admin
- `/admin`: nhap lieu ngay + nhap bu
- `/admin/users`: quan ly user
- `/admin/weights`: quan ly trong so
- `/admin/history`: lich su nhap va audit

## Ghi chu

- Schema DB o: `sql/schema.sql`
- App se tu dong khoi tao schema neu chua co bang.
- Docker can Docker Desktop dang chay de build/start stack.
