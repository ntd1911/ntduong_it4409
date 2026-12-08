const express = require("express");
const Permission = require("../models/Permission");
const { authenticate, requirePermission } = require("../middleware/auth");
const { detail, fail, permissionList } = require("../utils/http");

const router = express.Router();

// Danh mục quyền chỉ có API đọc. resource cho phép lọc theo nhóm tài nguyên.
router.get("/", authenticate, requirePermission("permissions:read"), async (req, res) => {
  const { resource } = req.query;
  if (resource !== undefined && (typeof resource !== "string" || !resource.trim())) {
    return fail(res, 400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", [
      detail("resource", "INVALID_VALUE", "resource phải là chuỗi có giá trị."),
    ]);
  }

  const filter = resource === undefined ? {} : { resource: resource.trim() };
  const permissions = await Permission.find(filter).sort({ resource: 1, code: 1 });
  return res.json(permissionList(permissions));
});

module.exports = router;
