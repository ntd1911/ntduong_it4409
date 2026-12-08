require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const { detail, fail } = require("./utils/http");

const app = express();

// Chỉ cho JavaScript trên các origin đã cấu hình đọc phản hồi từ API.
const allowedOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
    callback(null, !origin || allowedOrigins.includes(origin));
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
  allowedHeaders: ["Authorization", "Content-Type"],
  exposedHeaders: ["Location"],
}));

// Đọc body JSON trước khi chuyển request cho các router.
app.use(express.json({ limit: "100kb" }));

app.use("/api/v1", require("./routes/auth"));
app.use("/api/v1/users", require("./routes/users"));
app.use("/api/v1/roles", require("./routes/roles"));
app.use("/api/v1/permissions", require("./routes/permissions"));

// Đặt sau các router để chỉ trả 404 khi không có endpoint phù hợp.
app.use((req, res) => {
  return fail(res, 404, "ENDPOINT_NOT_FOUND",
    `Không có endpoint ${req.method} ${req.path}.`);
});

// Express nhận diện middleware xử lý lỗi bằng đủ bốn tham số.
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") {
    return fail(res, 400, "MALFORMED_JSON", "Body không phải JSON hợp lệ.");
  }

  // Chỉ mục unique vẫn bắt được lỗi trùng sau khi các request kiểm tra song song.
  if (err.code === 11000) {
    const fields = err.keyPattern ?? {};
    if (Object.hasOwn(fields, "email")) return fail(res, 409, "EMAIL_ALREADY_EXISTS", "Email đã được sử dụng.");
    if (Object.hasOwn(fields, "code")) return fail(res, 409, "ROLE_CODE_EXISTS", "Mã vai trò đã được sử dụng.");
    return fail(res, 409, "CONFLICT", "Dữ liệu bị trùng.");
  }

  // Trả lỗi từ validator của Mongoose theo cấu trúc lỗi chung của API.
  if (err instanceof mongoose.Error.ValidationError) {
    const details = Object.values(err.errors).map((error) => detail(
      error.path,
      error.kind === "required" ? "REQUIRED" : "INVALID_VALUE",
      error.message
    ));
    return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  }

  console.error(err.name);
  return fail(res, 500, "INTERNAL_ERROR", "Đã có lỗi phía server.");
});

async function start() {
  // Kết nối MongoDB thành công rồi mới mở cổng nhận request.
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`Đã kết nối database: ${mongoose.connection.name}`);

  const port = Number(process.env.PORT || 3001);
  app.listen(port, () => {
    console.log(`Server đang chạy tại http://localhost:${port}`);
  });
}

start().catch((err) => {
  console.error("Không khởi động được server:", err.name);
  process.exitCode = 1;
});
