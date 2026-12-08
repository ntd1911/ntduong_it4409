const express = require("express");
const { authenticate, requirePermission } = require("../middleware/auth");
const { fail } = require("../utils/http");

const router = express.Router();

router.get("/", authenticate, requirePermission("users:read"), (req, res) => {
  // Thay phần trả 501 bằng truy vấn danh sách ở mục 2.3.
  return fail(res, 501, "NOT_IMPLEMENTED", "Chưa viết truy vấn danh sách.");
});

module.exports = router;