const express = require("express");
const User = require("../models/User");
const {
  detail, fail, isObjectId, notAllowedFields, parsePaging, parseSort,
  escapeRegex, pageMeta, userView,
} = require("../utils/http");
const { authenticate, requirePermission } = require("../middleware/auth");
const bcrypt = require("bcryptjs");
const Role = require("../models/Role");
const { missingPermissions } = require("../utils/rbac");

const PASSWORD_RE = /^(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

const router = express.Router();
// Xác thực token trước, sau đó kiểm tra quyền xem danh sách người dùng.
router.get("/", authenticate, requirePermission("users:read"), async (req, res) => {
  const { q, status, roleId, sort = "-createdAt" } = req.query;
  const details = [];
  const { page, limit } = parsePaging(req.query, details);
  const sortableFields = ["fullName", "email", "createdAt", "lastLoginAt"];

  // Gom lỗi của tất cả tham số để client thấy các chỗ cần sửa trong một lần.
  if (typeof sort !== "string" || !sort.trim()) {
    details.push(detail("sort", "INVALID_VALUE", "sort phải là chuỗi có giá trị."));
  }

  const sortOrder = typeof sort === "string"
    ? parseSort(sort, sortableFields, details)
    : {};

  if (status !== undefined && !["active", "locked"].includes(status)) {
    details.push(detail("status", "INVALID_VALUE", "status phải là active hoặc locked."));
  }
  if (roleId !== undefined &&
      (typeof roleId !== "string" || !isObjectId(roleId.toLowerCase()))) {
    details.push(detail("roleId", "INVALID_VALUE", "roleId phải là ObjectId hợp lệ."));
  }
  if (q !== undefined && (typeof q !== "string" || q.trim().length < 2)) {
    details.push(detail("q", "INVALID_VALUE", "q phải có ít nhất 2 ký tự."));
  }

  if (details.length > 0) {
    return fail(res, 400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);
  }

  // Khi không lọc trạng thái, vẫn loại tài khoản đã xóa mềm.
  const filter = { status: status ?? { $ne: "deleted" } };
  if (roleId !== undefined) filter.roles = roleId;

  if (q !== undefined) {
    // Tìm từ khóa nguyên văn trong tên hoặc email, không phân biệt hoa thường.
    const search = { $regex: escapeRegex(q.trim()), $options: "i" };
    filter.$or = [{ fullName: search }, { email: search }];
  }

  // Dùng cùng bộ lọc để lấy một trang và đếm tổng số kết quả.
  // Thêm _id vào thứ tự sắp xếp để xử lý các bản ghi có giá trị bằng nhau.
  const [users, totalItems] = await Promise.all([
    User.find(filter)
      .sort({ ...sortOrder, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("roles"),
    User.countDocuments(filter),
  ]);

  // userView chọn trường được trả về, nên phản hồi không chứa passwordHash.
  return res.json({
    data: users.map(userView),
    meta: pageMeta(page, limit, totalItems),
  });
});

router.post("/", authenticate, requirePermission("users:create"), async (req, res) => {
  const body = req.body ?? {};
  if (typeof body !== "object" || Array.isArray(body)) {
    return fail(res, 400, "VALIDATION_ERROR", "Body phải là một đối tượng JSON.");
  }

  // Chỉ nhận các trường mà client có quyền gửi khi tạo tài khoản.
  const details = notAllowedFields(body, [
    "email", "fullName", "phone", "password", "roleIds",
  ]);

  for (const field of ["email", "fullName"]) {
    if (typeof body[field] !== "string" || !body[field].trim()) {
      details.push(detail(field, "REQUIRED", `Vui lòng nhập ${field}.`));
    }
  }
  if (body.phone != null && typeof body.phone !== "string") {
    details.push(detail("phone", "INVALID_VALUE", "Số điện thoại phải là chuỗi hoặc null."));
  }
  if (typeof body.password !== "string" || !body.password) {
    details.push(detail("password", "REQUIRED", "Vui lòng nhập mật khẩu."));
  } else if (!PASSWORD_RE.test(body.password)) {
    details.push(detail("password", "WEAK_PASSWORD",
      "Mật khẩu cần ít nhất 8 ký tự, có chữ hoa, chữ số và ký tự đặc biệt."));
  }

  // Nếu gửi roleIds, kiểm tra kiểu mảng và định dạng từng ID trước khi truy vấn.
  if (body.roleIds !== undefined && (
    !Array.isArray(body.roleIds) ||
    body.roleIds.some((id) => typeof id !== "string" || !isObjectId(id.toLowerCase()))
  )) {
    details.push(detail("roleIds", "INVALID_VALUE", "roleIds phải là mảng ObjectId."));
  }

  if (details.length) {
    return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  }

  // Chuẩn hóa và bỏ ID trùng để so sánh được số vai trò tìm thấy.
  const roleIds = [...new Set((body.roleIds ?? []).map((id) => id.toLowerCase()))];
  let roles;
  if (roleIds.length > 0) {
    if (!req.permissions.has("roles:assign")) {
      return fail(res, 403, "FORBIDDEN", "Gán vai trò cần quyền roles:assign.");
    }

    roles = await Role.find({ _id: { $in: roleIds } });
    if (roles.length !== roleIds.length) {
      return fail(res, 400, "ROLE_NOT_FOUND", "Có vai trò không tồn tại trong roleIds.");
    }

    // Người gọi chỉ được gán vai trò chứa những quyền mà mình cũng có.
    const requestedPermissions = roles.flatMap((role) => role.permissions);
    if (missingPermissions(requestedPermissions, req.permissions).length > 0) {
      return fail(res, 403, "PRIVILEGE_ESCALATION", "Bạn không thể gán vai trò vượt quá quyền của mình.");
    }
  } else {
    const member = await Role.findOne({ code: "member" });
    if (!member) {
      return fail(res, 500, "INTERNAL_ERROR", "Chưa cấu hình vai trò mặc định member.");
    }
    roles = [member];
  }

  const email = body.email.trim().toLowerCase();
  // Chờ chỉ mục unique sẵn sàng, kể cả khi vừa khởi tạo database.
  await User.init();
  if (await User.exists({ email })) {
    return fail(res, 409, "EMAIL_ALREADY_EXISTS", "Email đã được sử dụng.");
  }

  let user;
  try {
    user = await User.create({
      email,
      fullName: body.fullName,
      phone: body.phone ?? null,
      passwordHash: await bcrypt.hash(body.password, 10),
      roles: roles.map((role) => role._id),
    });
  } catch (err) {
    // Hai request có thể cùng vượt qua bước kiểm tra email trước khi ghi.
    if (err.code === 11000) {
      return fail(res, 409, "EMAIL_ALREADY_EXISTS", "Email đã được sử dụng.");
    }
    throw err;
  }

  // Dùng lại dữ liệu vai trò đã đọc để trả hồ sơ mà không truy vấn thêm.
  return res.status(201)
    .location(`${req.baseUrl}/${user._id}`)
    .json(userView({ ...user.toObject(), roles }));
});

module.exports = router;
