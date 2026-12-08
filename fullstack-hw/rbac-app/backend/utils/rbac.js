const Role = require("../models/Role");
const User = require("../models/User");

// Tìm các quyền cần gán mà chính người gọi chưa có.
function missingPermissions(codes, myPermissions) {
  return [...new Set(codes)].filter((code) => !myPermissions.has(code));
}

async function isLastSuperAdmin(user) {
  if (user.status !== "active") return false;

  const superAdminRole = await Role.findOne({ code: "super-admin" });
  if (!superAdminRole) return false;

  // roles có thể chứa ObjectId hoặc bản ghi Role đã được populate.
  const hasSuperAdminRole = user.roles.some(
    (role) => String(role._id ?? role) === String(superAdminRole._id)
  );
  if (!hasSuperAdminRole) return false;

  // Đếm super-admin đang hoạt động, loại tài khoản đang được kiểm tra.
  const otherActiveAdmins = await User.countDocuments({
    _id: { $ne: user._id },
    status: "active",
    roles: superAdminRole._id,
  });

  return otherActiveAdmins === 0;
}

module.exports = { missingPermissions, isLastSuperAdmin };
