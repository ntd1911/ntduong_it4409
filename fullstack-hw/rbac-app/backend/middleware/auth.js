const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const Role = require("../models/Role");
const User = require("../models/User");
const { fail } = require("../utils/http");

async function authenticate(req, res, next) {
  // Tách chuỗi token khỏi header Authorization có dạng Bearer <token>.
  const authorization = req.get("Authorization") || "";
  const match = authorization.match(/^Bearer\s+(\S+)$/i);

  if (!match) {
    return fail(res, 401, "UNAUTHENTICATED", "Thiếu access token.");
  }

  // Chỉ dùng thông tin trong token sau khi kiểm tra chữ ký và hạn dùng.
  let payload;
  try {
    payload = jwt.verify(match[1], process.env.JWT_SECRET, {
      algorithms: ["HS256"],
    });
  } catch (err) {
    if (err.name === "TokenExpiredError") {
      return fail(res, 401, "TOKEN_EXPIRED", "Access token đã hết hạn.");
    }
    return fail(res, 401, "INVALID_TOKEN", "Access token không hợp lệ.");
  }

  if (!mongoose.isObjectIdOrHexString(payload?.sub)) {
    return fail(res, 401, "INVALID_TOKEN", "Access token không hợp lệ.");
  }

  // Nạp vai trò hiện tại từ MongoDB ở mỗi request để dùng đúng quyền mới nhất.
  const user = await User.findById(payload.sub).populate({ path: "roles", model: Role });

  if (!user || user.status !== "active") {
    return fail(res, 401, "INVALID_TOKEN", "Phiên đăng nhập không còn hiệu lực.");
  }

  // Gom quyền từ mọi vai trò vào Set để loại mã trùng và kiểm tra nhanh.
  req.user = user;
  req.permissions = new Set(
    user.roles.flatMap((role) => role?.permissions ?? [])
  );

  next();
}

// Dùng sau authenticate. Người gọi phải có đủ tất cả mã quyền được yêu cầu.
function requirePermission(...codes) {
  return (req, res, next) => {
    const missing = codes.filter((code) => !req.permissions.has(code));

    if (missing.length > 0) {
      return fail(res, 403, "FORBIDDEN", "Bạn không có đủ quyền.");
    }

    next();
  };
}

module.exports = { authenticate, requirePermission };
