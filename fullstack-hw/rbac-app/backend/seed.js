require("dotenv").config();

const { randomBytes } = require("node:crypto");
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const Permission = require("./models/Permission");
const Role = require("./models/Role");
const User = require("./models/User");

// Danh mục quyền dùng chung khi seed tài khoản sinh viên hoặc giảng viên.
const permissionCodes = [
  "users:read", "users:create", "users:update", "users:delete",
  "roles:read", "roles:create", "roles:update", "roles:delete",
  "roles:assign", "permissions:read",
];

const permissions = permissionCodes.map((code) => {
  const [resource, action] = code.split(":");
  return { code, resource, action };
});

const roles = [
  {
    code: "super-admin",
    name: "Quản trị viên tối cao",
    isSystem: true,
    permissions: permissionCodes,
  },
  {
    code: "member",
    name: "Thành viên",
    isSystem: true,
    permissions: [],
  },
  {
    code: "user-manager",
    name: "Quản lý người dùng",
    isSystem: true,
    permissions: ["users:read", "users:create", "users:update", "roles:read", "roles:assign", "permissions:read"],
  },
  {
    code: "auditor",
    name: "Kiểm toán viên",
    isSystem: true,
    permissions: ["users:read", "roles:read", "permissions:read"],
  },
  {
    code: "tro-giang",
    name: "Trợ giảng",
    isSystem: false,
    permissions: ["users:read"],
  },
];

const users = [
  {
    email: "duongc1lhp2015@gmail.com",
    fullName: "Nguyễn Tùng Dương",
    roleCodes: ["super-admin"],
    passwordEnv: "SEED_ADMIN_PASSWORD",
  },
  {
    emailEnv: "SEED_MANAGER_EMAIL",
    fullNameEnv: "SEED_MANAGER_NAME",
    roleCodes: ["user-manager"],
    passwordEnv: "SEED_MANAGER_PASSWORD",
  },
  {
    emailEnv: "SEED_AUDITOR_EMAIL",
    fullNameEnv: "SEED_AUDITOR_NAME",
    roleCodes: ["auditor", "tro-giang"],
    passwordEnv: "SEED_AUDITOR_PASSWORD",
  },
  {
    emailEnv: "SEED_MEMBER_EMAIL",
    fullNameEnv: "SEED_MEMBER_NAME",
    roleCodes: ["member"],
    passwordEnv: "SEED_MEMBER_PASSWORD",
  },
];

const teacherUsers = [
  { key: "ADMIN", email: "gv.admin@it4409.test", fullName: "Giảng viên - Quản trị", role: "super-admin" },
  { key: "MANAGER", email: "gv.manager@it4409.test", fullName: "Giảng viên - Quản lý", role: "user-manager" },
  { key: "AUDITOR", email: "gv.auditor@it4409.test", fullName: "Giảng viên - Kiểm tra", role: "auditor" },
  { key: "MEMBER", email: "gv.member@it4409.test", fullName: "Giảng viên - Thành viên", role: "member" },
];

// Kiểm tra thông tin tài khoản trong .env trước khi kết nối MongoDB.
function readStudentAccounts() {
  const requiredEnv = [
    "MONGODB_URI",
    ...users.flatMap(({ emailEnv, fullNameEnv, passwordEnv }) =>
      [emailEnv, fullNameEnv, passwordEnv].filter(Boolean)
    ),
  ];
  const missingEnv = requiredEnv.filter((key) => !process.env[key]?.trim());
  if (missingEnv.length) {
    throw new Error(`Thiếu biến môi trường: ${missingEnv.join(", ")}`);
  }

  const accounts = users.map((user) => ({
    email: (user.email ?? process.env[user.emailEnv]).trim().toLowerCase(),
    fullName: (user.fullName ?? process.env[user.fullNameEnv]).trim(),
    roleCodes: user.roleCodes,
    password: process.env[user.passwordEnv],
  }));
  if (new Set(accounts.map(({ email }) => email)).size !== accounts.length) {
    throw new Error("Các tài khoản seed phải có email khác nhau.");
  }
  return accounts;
}

function readTeacherAccounts() {
  const uri = new URL(process.env.MONGODB_URI);
  if (uri.protocol !== "mongodb+srv:" || uri.pathname !== "/it4409_rbac") {
    throw new Error("Hãy cấu hình MONGODB_URI trỏ tới database Atlas it4409_rbac trước.");
  }

  // Tạo mật khẩu một lần và dùng lại khi chạy --teachers lần sau.
  const credentialsPath = join(__dirname, ".env.teacher");
  if (!existsSync(credentialsPath)) {
    const lines = teacherUsers.flatMap(({ key, email }) => [
      `TEACHER_${key}_EMAIL=${email}`,
      `TEACHER_${key}_PASSWORD=Aa1!${randomBytes(18).toString("base64url")}`,
      "",
    ]);
    writeFileSync(credentialsPath, `${lines.join("\n")}\n`, { flag: "wx", mode: 0o600 });
  }

  const credentials = require("dotenv").parse(readFileSync(credentialsPath));
  return teacherUsers.map(({ key, email, fullName, role }) => {
    const password = credentials[`TEACHER_${key}_PASSWORD`];
    if (!password || credentials[`TEACHER_${key}_EMAIL`] !== email) {
      throw new Error(`Kiểm tra email và mật khẩu TEACHER_${key} trong .env.teacher.`);
    }
    return { email, fullName, roleCodes: [role], password };
  });
}

async function seed(accounts, verifyTeachers = false) {
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    await Promise.all([Permission.init(), Role.init(), User.init()]);

    // Chỉ thêm dữ liệu còn thiếu để chạy lại mà không ghi đè dữ liệu đã có.
    for (const permission of permissions) {
      await Permission.updateOne(
        { code: permission.code },
        { $setOnInsert: permission },
        { upsert: true, runValidators: true }
      );
    }

    // Tra ID theo mã vai trò vì User.roles cần ObjectId để lưu liên kết.
    const roleIdsByCode = new Map();
    const now = new Date();
    for (const role of roles) {
      const savedRole = await Role.findOneAndUpdate(
        { code: role.code },
        { $setOnInsert: { ...role, createdAt: now, updatedAt: now } },
        { upsert: true, returnDocument: "after", runValidators: true, timestamps: false }
      );
      roleIdsByCode.set(role.code, savedRole._id);
    }

    let createdUsers = 0;
    for (const account of accounts) {
      const accountRoleIds = account.roleCodes.map((code) => roleIdsByCode.get(code));
      const result = await User.updateOne(
        { email: account.email },
        {
          $setOnInsert: {
            email: account.email,
            fullName: account.fullName,
            passwordHash: await bcrypt.hash(account.password, 10),
            roles: accountRoleIds,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true, runValidators: true, timestamps: false }
      );
      createdUsers += result.upsertedCount;

      // Nếu tài khoản giảng viên đã tồn tại, kiểm tra thông tin thay vì tự đổi mật khẩu.
      if (verifyTeachers) {
        const savedUser = await User.findOne({ email: account.email }).select("+passwordHash");
        const validRole = savedUser?.roles.length === 1 && savedUser.roles[0].equals(accountRoleIds[0]);
        if (savedUser?.status !== "active" || !validRole ||
            !await bcrypt.compare(account.password, savedUser.passwordHash)) {
          throw new Error(`Tài khoản ${account.email} đã có cấu hình khác. Kiểm tra tài khoản và .env.teacher.`);
        }
      }
    }

    console.log(`Seed xong: ${permissions.length} quyền, ${roles.length} vai trò, ${createdUsers} người dùng mới.`);
  } finally {
    await mongoose.disconnect();
  }
}

async function main() {
  // Mặc định seed tài khoản thực hành. Cờ --teachers chọn bộ tài khoản giảng viên.
  const teachersOnly = process.argv.includes("--teachers");
  const accounts = teachersOnly ? readTeacherAccounts() : readStudentAccounts();
  await seed(accounts, teachersOnly);
  if (teachersOnly) console.log("Đã xác minh đủ bốn tài khoản giảng viên. Xem backend/.env.teacher.");
}

main().catch((err) => {
  console.error("Seed thất bại:", err.message);
  process.exitCode = 1;
});
