const express = require("express");
const Permission = require("../models/Permission");
const Role = require("../models/Role");
const User = require("../models/User");
const { authenticate, requirePermission } = require("../middleware/auth");
const { loadRole } = require("../middleware/role");
const { missingPermissions } = require("../utils/rbac");
const {
  detail, escapeRegex, fail, notAllowedFields,
  pageMeta, parsePaging, parseSort, permissionList, roleView,
} = require("../utils/http");

const router = express.Router();
router.use(authenticate);

// Tính số người đang mang vai trò, gồm cả tài khoản bị khóa nhưng chưa bị xóa.
const countUsers = (roleId) => User.countDocuments({ roles: roleId, status: { $ne: "deleted" } });

// Kiểm tra kiểu mảng trước khi truy vấn danh mục quyền.
async function checkPermissionList(permissions) {
  if (!Array.isArray(permissions) || !permissions.every((code) => typeof code === "string")) {
    return {
      code: "VALIDATION_ERROR",
      message: "Dữ liệu đầu vào không hợp lệ.",
      details: [detail("permissions", "INVALID_TYPE", "permissions phải là mảng mã quyền.")],
    };
  }

  const codes = [...new Set(permissions)];
  if (codes.length === 0) return null;

  const known = new Set((await Permission.find({ code: { $in: codes } }).select("code"))
    .map(({ code }) => code));
  const unknown = codes.filter((code) => !known.has(code));
  if (unknown.length === 0) return null;

  return {
    code: "PERMISSION_NOT_FOUND",
    message: "Có mã quyền không tồn tại.",
    details: unknown.map((code) => detail("permissions", "NOT_FOUND", `Quyền '${code}' không tồn tại.`)),
  };
}

router.get("/", requirePermission("roles:read"), async (req, res) => {
  const { q, sort = "name" } = req.query;
  const details = [];
  const { page, limit } = parsePaging(req.query, details);
  const validSort = typeof sort === "string" && sort.trim();
  if (!validSort) details.push(detail("sort", "INVALID_VALUE", "sort phải là chuỗi có giá trị."));
  const sortOrder = validSort ? parseSort(sort, ["name", "code", "createdAt"], details) : {};

  if (q !== undefined && typeof q !== "string") {
    details.push(detail("q", "INVALID_VALUE", "q phải là chuỗi."));
  }
  if (details.length > 0) {
    return fail(res, 400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);
  }

  const filter = {};
  if (q?.trim()) {
    const search = { $regex: escapeRegex(q.trim()), $options: "i" };
    filter.$or = [{ name: search }, { code: search }];
  }

  const [roles, totalItems] = await Promise.all([
    Role.find(filter).sort({ ...sortOrder, _id: 1 }).skip((page - 1) * limit).limit(limit),
    Role.countDocuments(filter),
  ]);
  const data = await Promise.all(roles.map(async (role) => roleView(role, await countUsers(role._id))));
  return res.json({ data, meta: pageMeta(page, limit, totalItems) });
});

router.post("/", requirePermission("roles:create"), async (req, res) => {
  const body = req.body ?? {};
  if (typeof body !== "object" || Array.isArray(body)) {
    return fail(res, 400, "VALIDATION_ERROR", "Body phải là một đối tượng JSON.");
  }
  const details = notAllowedFields(body, ["code", "name", "description", "permissions"]);
  for (const field of ["code", "name"]) {
    if (typeof body[field] !== "string" || !body[field].trim()) {
      details.push(detail(field, "REQUIRED", `Vui lòng nhập ${field}.`));
    }
  }
  if (body.description != null && typeof body.description !== "string") {
    details.push(detail("description", "INVALID_VALUE", "description phải là chuỗi hoặc null."));
  }
  if (details.length > 0) {
    return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  }

  const permissionError = await checkPermissionList(body.permissions);
  if (permissionError) {
    return fail(res, 400, permissionError.code, permissionError.message, permissionError.details);
  }

  const permissions = [...new Set(body.permissions)];
  if (missingPermissions(permissions, req.permissions).length > 0) {
    return fail(res, 403, "PRIVILEGE_ESCALATION", "Bạn không thể cấp quyền mà mình không có.");
  }

  // Chỉ mục unique vẫn chặn mã trùng nếu hai request chạy đồng thời.
  const code = body.code.trim();
  await Role.init();
  if (await Role.exists({ code })) {
    return fail(res, 409, "ROLE_CODE_EXISTS", "Mã vai trò đã được sử dụng.");
  }
  const role = await Role.create({ code, name: body.name, description: body.description, permissions });
  return res.status(201).location(`${req.baseUrl}/${role._id}`).json(roleView(role, 0));
});

router.get("/:roleId", requirePermission("roles:read"), loadRole, async (req, res) => {
  return res.json(roleView(req.role, await countUsers(req.role._id)));
});

router.patch("/:roleId", requirePermission("roles:update"), loadRole, async (req, res) => {
  const body = req.body ?? {};
  if (typeof body !== "object" || Array.isArray(body)) {
    return fail(res, 400, "VALIDATION_ERROR", "Body phải là một đối tượng JSON.");
  }
  const details = notAllowedFields(body, ["name", "description"]);
  if (Object.hasOwn(body, "name") && (typeof body.name !== "string" || !body.name.trim())) {
    details.push(detail("name", "INVALID_VALUE", "Tên vai trò phải là chuỗi có giá trị."));
  }
  if (body.description != null && typeof body.description !== "string") {
    details.push(detail("description", "INVALID_VALUE", "description phải là chuỗi hoặc null."));
  }
  if (details.length > 0) {
    return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  }

  // Chỉ gán trường xuất hiện trong body. save() kiểm tra lại schema.
  if (Object.hasOwn(body, "name")) req.role.name = body.name;
  if (Object.hasOwn(body, "description")) req.role.description = body.description;
  try {
    await req.role.save();
  } catch (err) {
    if (err.name === "DocumentNotFoundError") {
      return fail(res, 404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò.");
    }
    throw err;
  }

  return res.json(roleView(req.role, await countUsers(req.role._id)));
});

router.delete("/:roleId", requirePermission("roles:delete"), loadRole, async (req, res) => {
  const role = req.role;
  if (role.isSystem) {
    return fail(res, 409, "SYSTEM_ROLE_PROTECTED", "Không thể xóa vai trò hệ thống.");
  }
  if (await countUsers(role._id) > 0) {
    return fail(res, 409, "ROLE_IN_USE", "Vai trò đang được gán cho người dùng.");
  }
  const result = await Role.deleteOne({ _id: role._id, isSystem: false });
  if (result.deletedCount === 0) return fail(res, 404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò.");
  return res.status(204).end();
});

router.get("/:roleId/permissions", requirePermission("roles:read"), loadRole, async (req, res) => {
  const permissions = await Permission.find({ code: { $in: req.role.permissions } })
    .sort({ resource: 1, code: 1 });
  return res.json(permissionList(permissions));
});

router.put("/:roleId/permissions", requirePermission("roles:update"), loadRole, async (req, res) => {
  const role = req.role;
  if (role.isSystem) {
    return fail(res, 409, "SYSTEM_ROLE_PROTECTED", "Không thể đổi bộ quyền của vai trò hệ thống.");
  }

  const body = req.body ?? {};
  const details = notAllowedFields(body, ["permissions"]);
  if (details.length > 0) {
    return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  }
  const permissionError = await checkPermissionList(body.permissions);
  if (permissionError) {
    return fail(res, 400, permissionError.code, permissionError.message, permissionError.details);
  }

  // Người gọi phải sở hữu cả những quyền được thêm lẫn những quyền bị gỡ.
  const before = new Set(role.permissions);
  const after = new Set(body.permissions);
  const changed = [...after].filter((code) => !before.has(code))
    .concat([...before].filter((code) => !after.has(code)));
  if (missingPermissions(changed, req.permissions).length > 0) {
    return fail(res, 403, "PRIVILEGE_ESCALATION", "Bạn không thể thêm hoặc gỡ quyền mà mình không có.");
  }
  if (changed.length === 0) return res.json(roleView(role, await countUsers(role._id)));

  // Chỉ ghi nếu bộ quyền vẫn giống lúc đã kiểm tra để tránh ghi đè cập nhật khác.
  const updated = await Role.findOneAndUpdate(
    { _id: role._id, isSystem: false, permissions: role.permissions },
    { $set: { permissions: [...after] } },
    { returnDocument: "after", runValidators: true }
  );
  if (!updated) {
    if (!(await Role.exists({ _id: role._id }))) {
      return fail(res, 404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò.");
    }
    return fail(res, 409, "CONFLICT", "Bộ quyền đã thay đổi. Tải lại vai trò rồi thử lại.");
  }
  return res.json(roleView(updated, await countUsers(updated._id)));
});

module.exports = router;
