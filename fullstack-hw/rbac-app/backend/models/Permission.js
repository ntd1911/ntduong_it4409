const mongoose = require("mongoose");

const permissionSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true }, // e.g., "user:create", "user:read", "user:update", "user:delete
  resource: { type: String, required: true },       // e.g., "user", "role", "permission"
  action: { type: String, required: true },         // e.g., "create", "read", "update", "delete"
  description: { type: String, default: "" },       
});

module.exports = mongoose.model("Permission", permissionSchema);