require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const { fail } = require("./utils/http");

const app = express();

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

app.use(express.json({ limit: "100kb" }));

// Bỏ dấu // sau khi routes/auth.js đã export router ở mục 1.9.
// app.use("/api/v1", require("./routes/auth"));

app.use((req, res) => {
  return fail(res, 404, "ENDPOINT_NOT_FOUND",
    `Không có endpoint ${req.method} ${req.path}.`);
});

app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") {
    return fail(res, 400, "MALFORMED_JSON", "Body không phải JSON hợp lệ.");
  }

  console.error(err.name);
  return fail(res, 500, "INTERNAL_ERROR", "Đã có lỗi phía server.");
});

async function start() {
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