const mongoose = require("mongoose");

const roleSchema = new mongoose.Schema(
  {
    // code dùng trong logic phân quyền. name là tên hiển thị trên giao diện.
    code: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      match: /^[a-z][a-z0-9-]{2,49}$/,
      immutable: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 100,
    },
    description: { type: String, default: null },
    // isSystem đánh dấu các vai trò mặc định được bảo vệ khi chỉnh sửa hoặc xóa.
    isSystem: { type: Boolean, default: false, immutable: true },
    // Vai trò lưu trực tiếp các mã quyền như "users:read".
    permissions: { type: [String], default: [] },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Role", roleSchema);
