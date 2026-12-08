const Role = require("../models/Role");
const User = require("../models/User");

function missingPermissions(codes, myPermissions) {
  return [...new Set(codes)].filter((code) => !myPermissions.has(code));
}

async function isLastSuperAdmin(user) {
  if (user.status !== "active") return false;

  const superAdminRole = await Role.findOne({ code: "super-admin" });
  if (!superAdminRole) return false;

  const hasSuperAdminRole = user.roles.some(
    (role) => String(role._id ?? role) === String(superAdminRole._id)
  );
  if (!hasSuperAdminRole) return false;

  const otherActiveAdmins = await User.countDocuments({
    _id: { $ne: user._id },
    status: "active",
    roles: superAdminRole._id,
  });

  return otherActiveAdmins === 0;
}

module.exports = { missingPermissions, isLastSuperAdmin };