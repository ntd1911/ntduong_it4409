const mongoose = require("mongoose");

// Mỗi mã quyền có dạng tài nguyên:hành động, ví dụ users:read.
const permissionSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true },
  resource: { type: String, required: true },
  action: { type: String, required: true },
  description: { type: String, default: "" },
});

module.exports = mongoose.model("Permission", permissionSchema);
