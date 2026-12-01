const db = require("../db");

const email = String(process.argv[2] || "").trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("Usage: node scripts/grant-admin.js verified-user@example.com");
  process.exitCode = 1;
} else {
  const result = db.prepare(`
    UPDATE users SET is_admin = 1
    WHERE email = ? AND email_verified = 1 AND is_active = 1
  `).run(email);
  if (!result.changes) {
    console.error("No active, verified user matched that email.");
    process.exitCode = 1;
  } else {
    console.log("Administrator access granted.");
  }
}
