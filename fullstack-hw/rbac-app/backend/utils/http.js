const mongoose = require("mongoose");
// Gửi lỗi theo định dạng thống nhất { error: { code, message, details? } }
function fail(res, status, code, message, details) {
const error = { code, message };
if (details && details.length) error.details = details;
return res.status(status).json({ error });
}
const detail = (field, issue, message) => ({ field, issue, message });
// Lỗi cho các trường không nằm trong allow-list (chống mass assignment)
function notAllowedFields(body, allowed) {
return Object.keys(body || {})
.filter((k) => !allowed.includes(k))
.map((k) => detail(k, "FIELD_NOT_ALLOWED", `Trường '${k}' không được phép gửi
lên endpoint này.`));
}
const isObjectId = (id) => mongoose.isValidObjectId(id) && String(new
mongoose.Types.ObjectId(id)) === String(id);
// Đọc và kiểm tra page/limit
function parsePaging(query, details) {
const page = query.page === undefined ? 1 : Number(query.page);
const limit = query.limit === undefined ? 10 : Number(query.limit);
if (!Number.isInteger(page) || page < 1) details.push(detail("page",
"INVALID_VALUE", "page phải là số nguyên ≥ 1."));
if (!Number.isInteger(limit) || limit < 1 || limit > 100)
details.push(detail("limit", "OUT_OF_RANGE", "limit phải trong khoảng 1–100."));
return { page, limit };
}
// sort=-createdAt,fullName -> { createdAt: -1, fullName: 1 }
function parseSort(raw, allowed, details) {
const sort = {};
for (const part of String(raw).split(",").map((s) => s.trim()).filter(Boolean))
{
const field = part.replace(/^-/, "");
if (!allowed.includes(field)) {
details.push(detail("sort", "FIELD_NOT_SORTABLE", `Không sắp xếp được theo
'${field}'.`));
continue;
}
sort[field] = part.startsWith("-") ? -1 : 1;
}
return sort;
}
// Thoát ký tự đặc biệt trước khi đưa từ khóa vào $regex
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pageMeta = (page, limit, totalItems) => ({ page, limit, totalItems,
totalPages: Math.max(1, Math.ceil(totalItems / limit)) });
// ---- Biểu diễn tài nguyên: CHỈ chọn trường được phép trả ra ----
const roleSummary = (r) => ({ id: String(r._id), code: r.code, name: r.name });

// Ánh xạ _id thành id và chọn trường hồ sơ an toàn cho phản hồi JSON.
function userView(user) {
  return {
    id: String(user._id),
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    status: user.status,
    roles: (user.roles || [])
      .filter((role) => role && role.code)
      .map((role) => ({
        id: String(role._id),
        code: role.code,
        name: role.name,
      })),
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
// userCount do route tính rồi truyền vào cùng với dữ liệu của vai trò.
function roleView(r, userCount) {
return {
id: String(r._id), code: r.code, name: r.name, description: r.description,
isSystem: r.isSystem, permissions: [...r.permissions], userCount,
createdAt: r.createdAt, updatedAt: r.updatedAt,
};
}

// Danh mục chỉ trả các trường mô tả quyền và tổng số bản ghi.
function permissionList(permissions) {
  const data = permissions.map(({ code, resource, action, description }) => ({
    code, resource, action, description,
  }));
  return { data, meta: { totalItems: data.length } };
}

module.exports = { fail, detail, notAllowedFields, isObjectId, parsePaging,
parseSort, escapeRegex, pageMeta, userView, roleView, roleSummary, permissionList };
