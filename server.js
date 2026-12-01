const path = require("node:path");
const http = require("node:http");
const crypto = require("node:crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const nodemailer = require("nodemailer");
const multer = require("multer");
const { Server } = require("socket.io");
const db = require("./db");

const PORT = Number(process.env.PORT) || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
if (
  !JWT_SECRET ||
  JWT_SECRET.length < 32 ||
  /^(?:replace-with|change-me|your-secret)/i.test(JWT_SECRET)
) {
  throw new Error("Set JWT_SECRET to a random string of at least 32 characters.");
}
const APP_BASE_URL = (process.env.APP_BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, "");
const APP_ORIGIN = new URL(APP_BASE_URL).origin;
const SESSION_COOKIE = "maxtech_session";
const SESSION_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

const app = express();
app.set('trust proxy', 1);
const httpServer = http.createServer(app);
const socketHandshakeWindows = new Map();
let lastSocketWindowCleanup = 0;
function allowSocketHandshake(req, callback) {
  const now = Date.now();
  const ip = req.socket.remoteAddress || "unknown";
  let window = socketHandshakeWindows.get(ip);
  if (!window || now >= window.resetAt) {
    window = { count: 0, resetAt: now + 15 * 60 * 1000 };
    socketHandshakeWindows.set(ip, window);
  }
  if (window.count >= 120) {
    callback(null, false);
    return;
  }
  window.count += 1;
  if (now - lastSocketWindowCleanup > 60 * 1000) {
    for (const [address, activeWindow] of socketHandshakeWindows) {
      if (now >= activeWindow.resetAt) socketHandshakeWindows.delete(address);
    }
    lastSocketWindowCleanup = now;
  }
  app.disable('x-power-by');
  const origin = req.headers.origin;
  const fetchSite = req.headers["sec-fetch-site"];
  if ((origin && origin !== APP_ORIGIN) || (!origin && fetchSite && fetchSite !== "same-origin")) {
    callback(null, false);
    return;
  }
  callback(null, true);
}
const io = new Server(httpServer, {
  maxHttpBufferSize: 64 * 1024,
  allowRequest: allowSocketHandshake
});
const FEED_CATEGORIES = ["Update", "Showcase", "Question", "Opportunity"];
const PROJECT_CATEGORIES = ["Web Development", "Mobile Apps", "AI & Data", "Cybersecurity", "Design", "Business Tools", "Other"];
const mailConfigured = Boolean(
  process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS &&
  process.env.SMTP_FROM && process.env.APP_BASE_URL
);
const mailTransport = mailConfigured ? nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT) || 587,
  secure: Number(process.env.SMTP_PORT) === 465,
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
}) : null;



const siteRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 1200,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many requests. Please wait before trying again." }
});
const apiRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 600,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many API requests. Please wait before trying again." }
});
app.use(siteRateLimit);
app.use("/api", apiRateLimit);
app.use("/api", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use(express.json({ limit: "50kb" }));
app.use(express.static(path.join(__dirname, "public"), { dotfiles: "deny", index: false }));

function cookieValue(req, name) {
  const cookies = String(req.headers.cookie || "").split(";");
  const entry = cookies.map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return entry ? entry.slice(name.length + 1) : "";
}

function setSessionCookie(res, user) {
  const token = jwt.sign(
    { id: user.id, tokenVersion: user.token_version },
    JWT_SECRET,
    { algorithm: "HS256", expiresIn: "7d" }
  );
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge: SESSION_MAX_AGE,
    path: "/"
  });
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/"
  });
}

function originGuard(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.get("origin");
  const expectedOrigin = new URL(APP_BASE_URL).origin;
  if (origin && origin !== expectedOrigin) {
    return res.status(403).json({ error: "Request origin is not allowed." });
  }
  if (!origin && cookieValue(req, SESSION_COOKIE)) {
    return res.status(403).json({ error: "A same-origin request is required." });
  }
  next();
}
app.use("/api", originGuard);

function auth(req, res, next) {
  let claims;
  try {
    const token = cookieValue(req, SESSION_COOKIE);
    claims = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    clearSessionCookie(res);
    return res.status(401).json({ error: "Please sign in to continue." });
  }
  const user = db.prepare(`
    SELECT id, name, email, role, bio, skills, email_verified, is_admin, is_active,
      token_version, avatar_mime, headline, portfolio_url FROM users WHERE id = ?
  `).get(claims.id);
  if (!user || !user.is_active || !user.email_verified || user.token_version !== claims.tokenVersion) {
    clearSessionCookie(res);
    return res.status(401).json({ error: "Please sign in to continue." });
  }
  req.user = safeUser(user);
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: "This action is not available for your role." });
    }
    next();
  };
}

function safeUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    bio: row.bio || "",
    skills: row.skills || "",
    headline: row.headline || "",
    portfolioUrl: row.portfolio_url || "",
    emailVerified: Boolean(row.email_verified),
    isAdmin: Boolean(row.is_admin),
    avatarUrl: row.avatar_mime ? `/api/users/${row.id}/avatar` : null
  };
}

function createToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function tokenExpiry(minutes) {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

function positivePage(value) {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? Math.min(page, 1000000) : 1;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}

async function sendAccountEmail(to, subject, text, html) {
  if (!mailTransport) throw new Error("SMTP is not configured.");
  await mailTransport.sendMail({ from: process.env.SMTP_FROM, to, subject, text, html });
}

function authRateLimit(max, windowMs = 15 * 60 * 1000) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many attempts. Please wait and try again." }
  });
}

const loginAccountRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator(req) {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    return `account:${crypto.createHash("sha256").update(email).digest("hex")}`;
  },
  message: { error: "Too many unsuccessful attempts for this account. Try again later." }
});

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function requireAdmin(req, res, next) {
  if (!req.user.isAdmin) return res.status(403).json({ error: "Administrator access is required." });
  next();
}

function projectById(id) {
  const project = db.prepare(`
    SELECT p.*, u.name AS client_name
    FROM projects p JOIN users u ON u.id = p.client_id
    WHERE p.id = ?
  `).get(id);
  return project ? { ...project, status: project.completed_at ? "completed" : project.status } : null;
}

function assignedMember(projectId, userId) {
  const project = db.prepare("SELECT client_id, assigned_programmer_id FROM projects WHERE id = ?").get(projectId);
  return project && (project.client_id === userId || project.assigned_programmer_id === userId);
}

function directConversationById(id) {
  return db.prepare(`
    SELECT id, admin_id, user_id, conversation_type, marketplace_project_id
    FROM direct_conversations WHERE id = ?
  `).get(id);
}

function directConversationMember(conversationId, userId) {
  const conversation = directConversationById(conversationId);
  return conversation && (conversation.admin_id === userId || conversation.user_id === userId)
    ? conversation
    : null;
}

function conversationRoom(id) {
  return `direct:${id}`;
}

function userRoom(id) {
  return `user:${id}`;
}

function createNotification(recipientId, actorId, type, entityType, entityId, body) {
  if (!recipientId || recipientId === actorId) return;
  const result = db.prepare(`
    INSERT INTO notifications (recipient_id, actor_id, type, entity_type, entity_id, body)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(recipientId, actorId, type, entityType, entityId, body);
  const row = db.prepare(`
    SELECT n.id, n.type, n.entity_type AS entityType, n.entity_id AS entityId,
      n.body, n.read_at AS readAt, n.created_at AS createdAt,
      u.id AS actorId, u.name AS actorName, u.avatar_mime AS actorAvatarMime
    FROM notifications n LEFT JOIN users u ON u.id = n.actor_id WHERE n.id = ?
  `).get(result.lastInsertRowid);
  io.to(userRoom(recipientId)).emit("new-notification", {
    ...row,
    actorAvatarUrl: row.actorAvatarMime ? `/api/users/${row.actorId}/avatar` : null
  });
}

function sendImage(res, image) {
  res.set({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.type(image.mime).send(Buffer.from(image.data));
}

function sendAudio(res, audio) {
  res.set({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.type(audio.mime).send(Buffer.from(audio.data));
}

const audioMimeTypes = new Set(["audio/webm", "audio/ogg", "audio/mp4", "audio/wav"]);
const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 2, fieldSize: 2048, parts: 3 },
  fileFilter(req, file, callback) {
    const mime = file.mimetype.split(";")[0].toLowerCase();
    if (!audioMimeTypes.has(mime)) {
      return callback(new Error("Voice notes must be WebM, Ogg, MP4, or WAV audio."));
    }
    callback(null, true);
  }
}).single("audio");

function receiveAudio(req, res, next) {
  audioUpload(req, res, (error) => {
    if (error instanceof multer.MulterError) {
      return res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400)
        .json({ error: "Voice notes may not exceed 5 MB." });
    }
    if (error) return res.status(400).json({ error: error.message || "Voice note upload was rejected." });
    next();
  });
}

function audioMimeFromBuffer(buffer) {
  if (buffer.length >= 4 && buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return "audio/webm";
  }
  if (buffer.length >= 4 && buffer.toString("ascii", 0, 4) === "OggS") return "audio/ogg";
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WAVE") {
    return "audio/wav";
  }
  if (buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp") return "audio/mp4";
  return null;
}

function validateAudio(file) {
  if (!file) return null;
  const mime = audioMimeFromBuffer(file.buffer);
  const declaredMime = file.mimetype.split(";")[0].toLowerCase();
  return mime && mime === declaredMime ? mime : false;
}

function disconnectUserSockets(userId) {
  for (const socket of io.sockets.sockets.values()) {
    if (socket.user && socket.user.id === userId) socket.disconnect(true);
  }
}

const socketEventWindows = new Map();
let lastSocketEventCleanup = 0;
function allowSocketEvent(socket, event, limit, windowMs) {
  const now = Date.now();
  const key = `${socket.user.id}:${event}`;
  let counter = socketEventWindows.get(key);
  if (!counter || now >= counter.resetAt) {
    counter = { count: 0, resetAt: now + windowMs };
    socketEventWindows.set(key, counter);
  }
  if (counter.count >= limit) return false;
  counter.count += 1;
  if (now - lastSocketEventCleanup > 60 * 1000) {
    for (const [eventKey, activeWindow] of socketEventWindows) {
      if (now >= activeWindow.resetAt) socketEventWindows.delete(eventKey);
    }
    lastSocketEventCleanup = now;
  }
  return true;
}

app.post("/api/auth/register", authRateLimit(5, 60 * 60 * 1000), asyncRoute(async (req, res) => {
  const { name, email, password, role, bio = "", skills = "" } = req.body || {};
  if (
    typeof name !== "string" || typeof email !== "string" || typeof password !== "string" ||
    !["client", "programmer", "learner"].includes(role) ||
    typeof bio !== "string" || typeof skills !== "string"
  ) {
    return res.status(400).json({ error: "Name, email, password, and a valid role are required." });
  }
  if (!name.trim() || password.length < 12 || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({ error: "Password must be at least 12 characters and no more than 72 bytes." });
  }
  if (name.trim().length > 80 || bio.length > 500 || skills.length > 200 || email.length > 254) {
    return res.status(400).json({ error: "One or more profile fields are too long." });
  }
  const normalizedEmail = String(email).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    return res.status(400).json({ error: "Enter a valid email address." });
  }
  if (!mailConfigured) {
    return res.status(503).json({ error: "Email delivery is not configured. Please contact the site administrator." });
  }
  let userId;
  const verificationToken = createToken();
  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const result = db.prepare(`
      INSERT INTO users (
        name, email, password_hash, role, bio, skills,
        email_verified, email_verification_token_hash, email_verification_expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(
      name.trim(), normalizedEmail, passwordHash, role,
      bio.trim(), skills.trim(),
      hashToken(verificationToken), tokenExpiry(24 * 60)
    );
    userId = Number(result.lastInsertRowid);
    const link = `${APP_BASE_URL}/?verify=${encodeURIComponent(verificationToken)}`;
    await sendAccountEmail(
      normalizedEmail,
      "Verify your Maxtech Innovate email",
      `Verify your email address by opening this link: ${link}\n\nThis link expires in 24 hours.`,
      `<p>Welcome to Maxtech Innovate. Verify your email address using the link below.</p><p><a href="${link}">Verify email address</a></p><p>This link expires in 24 hours.</p>`
    );
    res.status(201).json({ message: "Account created. Check your email to verify your address before signing in." });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE" || error.errcode === 2067) {
      return res.status(409).json({ error: "An account with that email already exists." });
    }
    if (userId) {
      console.error("Verification email could not be sent for newly-created account.");
      return res.status(503).json({
        error: "Your account was created, but the verification email could not be sent. Please request a new email.",
        code: "VERIFICATION_EMAIL_FAILED"
      });
    }
    console.error("Registration failed:", error);
    res.status(500).json({ error: "Could not create account." });
  }
}));

app.post("/api/auth/login", authRateLimit(20), loginAccountRateLimit, asyncRoute(async (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== "string" || email.length > 254 || typeof password !== "string" || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  const row = db.prepare(`
    SELECT id, name, email, role, bio, skills, password_hash, email_verified, is_admin,
      is_active, token_version, avatar_mime, headline, portfolio_url FROM users WHERE email = ?
  `).get(email.trim().toLowerCase());
  if (!row || !(await bcrypt.compare(String(password || ""), row.password_hash))) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  if (!row.is_active) return res.status(403).json({ error: "This account is currently disabled." });
  if (!row.email_verified) {
    return res.status(403).json({ error: "Please verify your email before signing in.", code: "EMAIL_NOT_VERIFIED" });
  }
  setSessionCookie(res, row);
  res.json({ user: safeUser(row) });
}));

app.post("/api/auth/verify-email", authRateLimit(20), (req, res) => {
  const token = String(req.body && req.body.token || "");
  if (!token || token.length > 200) return res.status(400).json({ error: "This verification link is invalid or expired." });
  const result = db.prepare(`
    UPDATE users SET email_verified = 1,
      email_verification_token_hash = NULL, email_verification_expires_at = NULL
    WHERE email_verification_token_hash = ? AND email_verification_expires_at > ?
  `).run(hashToken(token), new Date().toISOString());
  if (!result.changes) return res.status(400).json({ error: "This verification link is invalid or expired." });
  res.json({ message: "Email verified. You can now sign in." });
});

app.post("/api/auth/resend-verification", authRateLimit(5, 60 * 60 * 1000), asyncRoute(async (req, res) => {
  const email = String(req.body && req.body.email || "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Enter a valid email address." });
  }
  if (!mailConfigured) {
    return res.status(503).json({ error: "Email delivery is not configured. Please contact the site administrator." });
  }
  const row = db.prepare("SELECT id, email FROM users WHERE email = ? AND email_verified = 0 AND is_active = 1").get(email);
  if (row && mailConfigured) {
    const token = createToken();
    db.prepare(`
      UPDATE users SET email_verification_token_hash = ?, email_verification_expires_at = ?
      WHERE id = ?
    `).run(hashToken(token), tokenExpiry(24 * 60), row.id);
    const link = `${APP_BASE_URL}/?verify=${encodeURIComponent(token)}`;
    try {
      await sendAccountEmail(
        row.email,
        "Verify your Maxtech Innovate email",
        `Verify your email address by opening this link: ${link}\n\nThis link expires in 24 hours.`,
        `<p>Verify your email address using the link below.</p><p><a href="${link}">Verify email address</a></p><p>This link expires in 24 hours.</p>`
      );
    } catch (error) {
      console.error("Could not send verification email:", error);
    }
  }
  res.json({ message: "If that account needs verification, a link will be sent if email delivery is available." });
}));

app.post("/api/auth/forgot-password", authRateLimit(5, 60 * 60 * 1000), asyncRoute(async (req, res) => {
  const email = String(req.body && req.body.email || "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Enter a valid email address." });
  }
  if (!mailConfigured) {
    return res.status(503).json({ error: "Email delivery is not configured. Please contact the site administrator." });
  }
  const row = db.prepare("SELECT id, email FROM users WHERE email = ? AND is_active = 1").get(email);
  if (row && mailConfigured) {
    const token = createToken();
    db.prepare("UPDATE users SET password_reset_token_hash = ?, password_reset_expires_at = ? WHERE id = ?")
      .run(hashToken(token), tokenExpiry(60), row.id);
    const link = `${APP_BASE_URL}/?reset=${encodeURIComponent(token)}`;
    try {
      await sendAccountEmail(
        row.email,
        "Reset your Maxtech Innovate password",
        `Reset your password using this link: ${link}\n\nThis link expires in 60 minutes. If you did not ask for a reset, ignore this email.`,
        `<p>Use the link below to reset your Maxtech Innovate password. If you did not request this, ignore this email.</p><p><a href="${link}">Reset password</a></p><p>This link expires in 60 minutes.</p>`
      );
    } catch (error) {
      console.error("Could not send password reset email:", error);
    }
  }
  res.json({ message: "If an active account matches that email, a reset link will be sent if email delivery is available." });
}));

app.post("/api/auth/reset-password", authRateLimit(10), asyncRoute(async (req, res) => {
  const token = String(req.body && req.body.token || "");
  const password = String(req.body && req.body.password || "");
  if (!token || token.length > 200 || password.length < 12 || Buffer.byteLength(password, "utf8") > 72) {
    return res.status(400).json({ error: "Use a valid reset link and a password of 12 to 72 bytes." });
  }
  const row = db.prepare(`
    SELECT id FROM users WHERE password_reset_token_hash = ? AND password_reset_expires_at > ? AND is_active = 1
  `).get(hashToken(token), new Date().toISOString());
  if (!row) return res.status(400).json({ error: "This reset link is invalid or expired." });
  const passwordHash = await bcrypt.hash(password, 12);
  db.prepare(`
    UPDATE users SET password_hash = ?, token_version = token_version + 1,
      password_reset_token_hash = NULL, password_reset_expires_at = NULL
    WHERE id = ?
  `).run(passwordHash, row.id);
  disconnectUserSockets(row.id);
  clearSessionCookie(res);
  res.json({ message: "Password updated. Sign in with your new password." });
}));

app.post("/api/auth/logout", (req, res) => {
  let claims;
  try {
    claims = jwt.verify(cookieValue(req, SESSION_COOKIE), JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    claims = null;
  }
  if (claims) {
    db.prepare("UPDATE users SET token_version = token_version + 1 WHERE id = ?").run(claims.id);
    disconnectUserSockets(claims.id);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get("/api/me", auth, (req, res) => {
  res.json({ user: req.user });
});

app.patch("/api/me/profile", auth, (req, res) => {
  const { headline, bio, skills, portfolioUrl } = req.body || {};
  if (
    typeof headline !== "string" || headline.length > 120 ||
    typeof bio !== "string" || bio.length > 500 ||
    typeof skills !== "string" || skills.length > 200 ||
    typeof portfolioUrl !== "string" || portfolioUrl.length > 2048
  ) {
    return res.status(400).json({ error: "Profile fields must be within their character limits." });
  }
  let normalizedPortfolioUrl = "";
  if (portfolioUrl.trim()) {
    try {
      const url = new URL(portfolioUrl.trim());
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
        throw new Error("unsupported portfolio URL");
      }
      normalizedPortfolioUrl = url.href;
    } catch {
      return res.status(400).json({ error: "Portfolio links must be valid HTTP or HTTPS URLs." });
    }
  }
  db.prepare("UPDATE users SET headline = ?, bio = ?, skills = ?, portfolio_url = ? WHERE id = ?")
    .run(headline.trim(), bio.trim(), skills.trim(), normalizedPortfolioUrl, req.user.id);
  res.json({ user: safeUser(db.prepare(`
    SELECT id, name, email, role, bio, skills, headline, portfolio_url,
      email_verified, is_admin, avatar_mime
    FROM users WHERE id = ?
  `).get(req.user.id)) });
});

app.get("/api/users/:id/avatar", auth, (req, res) => {
  const user = db.prepare("SELECT avatar_data, avatar_mime FROM users WHERE id = ? AND is_active = 1").get(Number(req.params.id));
  if (!user || !user.avatar_data || !["image/jpeg", "image/png", "image/webp"].includes(user.avatar_mime)) {
    return res.sendStatus(404);
  }
  res.set({
    "Cache-Control": "private, max-age=300",
    "X-Content-Type-Options": "nosniff"
  });
  res.type(user.avatar_mime).send(Buffer.from(user.avatar_data));
});

const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 2, fieldSize: 2048, parts: 3 },
  fileFilter(req, file, callback) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      return callback(new Error("Profile pictures must be JPEG, PNG, or WebP."));
    }
    callback(null, true);
  }
});

function avatarMimeFromBuffer(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

app.put("/api/me/avatar", auth, (req, res, next) => {
  avatarUpload.single("avatar")(req, res, (error) => {
    if (error) {
      if (error instanceof multer.MulterError) {
        return res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: "Profile picture upload was rejected." });
      }
      return res.status(400).json({ error: error.message || "Profile picture upload was rejected." });
    }
    next();
  });
}, (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Choose a profile picture to upload." });
  const actualMime = avatarMimeFromBuffer(req.file.buffer);
  if (!actualMime || actualMime !== req.file.mimetype) {
    return res.status(400).json({ error: "The uploaded file is not a supported image." });
  }
  db.prepare("UPDATE users SET avatar_data = ?, avatar_mime = ? WHERE id = ?")
    .run(req.file.buffer, actualMime, req.user.id);
  res.json({ user: safeUser(db.prepare(`
    SELECT id, name, email, role, bio, skills, headline, portfolio_url,
      email_verified, is_admin, avatar_mime
    FROM users WHERE id = ?
  `).get(req.user.id)) });
});

app.delete("/api/me/avatar", auth, (req, res) => {
  db.prepare("UPDATE users SET avatar_data = NULL, avatar_mime = NULL WHERE id = ?").run(req.user.id);
  res.json({ user: safeUser(db.prepare(`
    SELECT id, name, email, role, bio, skills, headline, portfolio_url,
      email_verified, is_admin, avatar_mime
    FROM users WHERE id = ?
  `).get(req.user.id)) });
});

app.get("/api/admin/overview", auth, requireAdmin, (req, res) => {
  const users = db.prepare(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active,
      SUM(CASE WHEN email_verified = 1 THEN 1 ELSE 0 END) AS verified,
      SUM(CASE WHEN role = 'client' THEN 1 ELSE 0 END) AS clients,
      SUM(CASE WHEN role = 'programmer' THEN 1 ELSE 0 END) AS programmers,
      SUM(CASE WHEN role = 'learner' THEN 1 ELSE 0 END) AS learners
    FROM users WHERE is_deleted = 0
  `).get();
  const projects = db.prepare(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open,
      SUM(CASE WHEN status = 'assigned' THEN 1 ELSE 0 END) AS assigned
    FROM projects
  `).get();
  const messages = db.prepare(`
    SELECT (SELECT COUNT(*) FROM messages) + (SELECT COUNT(*) FROM direct_messages) AS total
  `).get();
  const feedPosts = db.prepare("SELECT COUNT(*) AS total FROM feed_posts").get();
  res.json({ users, projects, messages: messages.total, feedPosts: feedPosts.total });
});

app.get("/api/admin/users", auth, requireAdmin, (req, res) => {
  const query = String(req.query.q || "").trim().slice(0, 100);
  const page = positivePage(req.query.page);
  const limit = 50;
  const offset = (page - 1) * limit;
  const like = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  const where = query ? "WHERE is_deleted = 0 AND (name LIKE ? ESCAPE char(92) OR email LIKE ? ESCAPE char(92))" : "WHERE is_deleted = 0";
  const total = query
    ? db.prepare(`SELECT COUNT(*) AS count FROM users ${where}`).get(like, like).count
    : db.prepare("SELECT COUNT(*) AS count FROM users").get().count;
  const rows = db.prepare(`
    SELECT id, name, email, role, bio, skills, email_verified, is_active, is_admin, avatar_mime, created_at
    FROM users ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?
  `).all(...(query ? [like, like, limit, offset] : [limit, offset]));
  res.json({
    users: rows.map((row) => ({ ...safeUser(row), active: Boolean(row.is_active), createdAt: row.created_at })),
    page,
    limit,
    total
  });
});

app.patch("/api/admin/users/:id", auth, requireAdmin, (req, res) => {
  const userId = Number(req.params.id);
  const { name, role, bio, skills } = req.body || {};
  if (
    !Number.isSafeInteger(userId) || typeof name !== "string" ||
    !["client", "programmer", "learner"].includes(role) ||
    typeof bio !== "string" || typeof skills !== "string" ||
    !name.trim() || name.trim().length > 80 || bio.length > 500 || skills.length > 200
  ) {
    return res.status(400).json({ error: "Provide a name, valid role, and profile fields within their limits." });
  }
  const existing = db.prepare("SELECT id, role FROM users WHERE id = ? AND is_deleted = 0").get(userId);
  if (!existing) return res.status(404).json({ error: "User not found." });
  const result = db.prepare(`
    UPDATE users SET name = ?, role = ?, bio = ?, skills = ?,
      token_version = token_version + CASE WHEN role <> ? THEN 1 ELSE 0 END
    WHERE id = ? AND is_deleted = 0
  `).run(name.trim(), role, bio.trim(), skills.trim(), role, userId);
  if (!result.changes) return res.status(404).json({ error: "User not found." });
  if (existing.role !== role) disconnectUserSockets(userId);
  res.json({ user: safeUser(db.prepare(`
    SELECT id, name, email, role, bio, skills, email_verified, is_admin, avatar_mime
    FROM users WHERE id = ?
  `).get(userId)) });
});

app.patch("/api/admin/users/:id/status", auth, requireAdmin, (req, res) => {
  const userId = Number(req.params.id);
  const active = req.body && req.body.active;
  if (!Number.isSafeInteger(userId) || ![true, false].includes(active)) {
    return res.status(400).json({ error: "Provide a valid user and active status." });
  }
  if (userId === req.user.id && !active) {
    return res.status(400).json({ error: "You cannot disable your own administrator account." });
  }
  const result = db.prepare(`
    UPDATE users SET is_active = ?, token_version = token_version + 1 WHERE id = ? AND is_deleted = 0
  `).run(active ? 1 : 0, userId);
  if (!result.changes) return res.status(404).json({ error: "User not found." });
  disconnectUserSockets(userId);
  res.json({ ok: true });
});

app.delete("/api/admin/users/:id", auth, requireAdmin, (req, res) => {
  const userId = Number(req.params.id);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    return res.status(400).json({ error: "Choose a valid user." });
  }
  if (userId === req.user.id) {
    return res.status(400).json({ error: "You cannot delete your own administrator account." });
  }
  const existing = db.prepare("SELECT id, is_admin, is_deleted FROM users WHERE id = ?").get(userId);
  if (!existing || existing.is_deleted) return res.status(404).json({ error: "User not found." });
  if (existing.is_admin) return res.status(403).json({ error: "Administrator accounts cannot be deleted here." });

  const deletedEmail = "deleted-" + userId + "-" + crypto.randomBytes(12).toString("hex") + "@deleted.invalid";
  const result = db.prepare(`
    UPDATE users SET
      name = 'Deleted user', email = ?, password_hash = ?, role = 'client',
      bio = '', skills = '', headline = '', portfolio_url = '',
      email_verified = 0, email_verification_token_hash = NULL,
      email_verification_expires_at = NULL, password_reset_token_hash = NULL,
      password_reset_expires_at = NULL, is_active = 0, is_deleted = 1,
      token_version = token_version + 1, avatar_data = NULL, avatar_mime = NULL
    WHERE id = ? AND is_admin = 0 AND is_deleted = 0
  `).run(deletedEmail, hashToken(createToken()), userId);
  if (!result.changes) return res.status(404).json({ error: "User not found." });
  disconnectUserSockets(userId);
  res.json({ ok: true, message: "User deleted. Their email can now be used to register again." });
});

app.post("/api/admin/users/:id/conversation", auth, requireAdmin, (req, res) => {
  const userId = Number(req.params.id);
  if (!Number.isSafeInteger(userId) || userId === req.user.id) {
    return res.status(400).json({ error: "Choose another valid user." });
  }
  const recipient = db.prepare("SELECT id, is_active, email_verified FROM users WHERE id = ?").get(userId);
  if (!recipient) return res.status(404).json({ error: "User not found." });
  if (!recipient.is_active || !recipient.email_verified) {
    return res.status(409).json({ error: "Only active, verified users can receive direct messages." });
  }
  db.prepare("INSERT INTO direct_conversations (admin_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING")
    .run(req.user.id, userId);
  const conversation = db.prepare("SELECT id FROM direct_conversations WHERE admin_id = ? AND user_id = ?")
    .get(req.user.id, userId);
  res.status(200).json({ conversationId: conversation.id });
});

app.get("/api/marketplace/projects", auth, (req, res) => {
  const query = String(req.query.q || "").trim().slice(0, 100);
  const category = String(req.query.category || "");
  const mine = req.query.mine === "1" && req.user.role === "programmer";
  if (category && !PROJECT_CATEGORIES.includes(category)) {
    return res.status(400).json({ error: "Choose a supported project category." });
  }
  const conditions = ["p.is_active = 1", "u.is_active = 1", "u.email_verified = 1", "u.role = 'programmer'"];
  const params = [];
  if (mine) {
    conditions.push("p.owner_id = ?");
    params.push(req.user.id);
  }
  if (category) {
    conditions.push("p.category = ?");
    params.push(category);
  }
  if (query) {
    const like = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
    conditions.push("(p.title LIKE ? ESCAPE '\\' OR p.description LIKE ? ESCAPE '\\' OR p.skills LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\')");
    params.push(like, like, like, like);
  }
  const projects = db.prepare(`
    SELECT p.id, p.owner_id AS ownerId, p.title, p.description, p.project_url AS projectUrl,
      p.price, p.category, p.skills, p.created_at AS createdAt,
      u.name AS ownerName, u.headline AS ownerHeadline, u.avatar_mime AS ownerAvatarMime
    FROM developer_projects p JOIN users u ON u.id = p.owner_id
    WHERE ${conditions.join(" AND ")}
    ORDER BY p.created_at DESC, p.id DESC LIMIT 200
  `).all(...params).map((project) => ({
    ...project,
    ownerAvatarUrl: project.ownerAvatarMime ? `/api/users/${project.ownerId}/avatar` : null
  }));
  res.json({ projects });
});

app.post("/api/marketplace/projects", auth, requireRole("programmer"), (req, res) => {
  const {
    title,
    description,
    projectUrl: projectUrlInput,
    price,
    category = "Other",
    skills = ""
  } = req.body || {};
  if (
    typeof title !== "string" || !title.trim() || title.trim().length > 100 ||
    typeof description !== "string" || !description.trim() || description.trim().length > 3000 ||
    typeof projectUrlInput !== "string" || projectUrlInput.trim().length > 2048 ||
    typeof price !== "string" || !price.trim() || price.trim().length > 100 ||
    typeof skills !== "string" || skills.length > 200 ||
    !PROJECT_CATEGORIES.includes(category)
  ) {
    return res.status(400).json({ error: "Provide a title, description, project link, price, valid category, and skills within their limits." });
  }
  let projectUrl;
  try {
    const url = new URL(projectUrlInput.trim());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new Error("unsupported project URL");
    }
    projectUrl = url.href;
  } catch {
    return res.status(400).json({ error: "Project links must be valid HTTP or HTTPS URLs without embedded credentials." });
  }
  const result = db.prepare(`
    INSERT INTO developer_projects (owner_id, title, description, project_url, price, category, skills)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    req.user.id,
    title.trim(),
    description.trim(),
    projectUrl,
    price.trim(),
    category,
    skills.trim()
  );
  res.status(201).json({ projectId: result.lastInsertRowid });
});

app.delete("/api/marketplace/projects/:id", auth, (req, res) => {
  const projectId = Number(req.params.id);
  if (!Number.isSafeInteger(projectId)) return res.status(400).json({ error: "Choose a valid marketplace project." });
  const project = db.prepare("SELECT id, owner_id FROM developer_projects WHERE id = ? AND is_active = 1").get(projectId);
  if (!project) return res.status(404).json({ error: "Marketplace project not found." });
  if (project.owner_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: "You can only remove your own marketplace project." });
  }
  db.prepare("UPDATE developer_projects SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
    .run(project.id);
  res.json({ ok: true });
});

app.post("/api/marketplace/projects/:id/contact", auth, requireRole("client"), (req, res) => {
  const projectId = Number(req.params.id);
  if (!Number.isSafeInteger(projectId)) return res.status(400).json({ error: "Choose a valid marketplace project." });
  const project = db.prepare(`
    SELECT p.id, p.owner_id, p.title, u.is_active, u.email_verified, u.role
    FROM developer_projects p JOIN users u ON u.id = p.owner_id
    WHERE p.id = ? AND p.is_active = 1
  `).get(projectId);
  if (!project) return res.status(404).json({ error: "Marketplace project is no longer available." });
  if (project.owner_id === req.user.id) return res.status(400).json({ error: "You cannot contact yourself about your own listing." });
  if (!project.is_active || !project.email_verified || project.role !== "programmer") {
    return res.status(409).json({ error: "This developer is not available for contact." });
  }
  const existing = db.prepare(`
    SELECT id, conversation_type FROM direct_conversations WHERE admin_id = ? AND user_id = ?
  `).get(req.user.id, project.owner_id);
  if (existing && existing.conversation_type !== "marketplace") {
    return res.status(409).json({ error: "A different private conversation already exists for this member pair." });
  }
  if (existing) {
    db.prepare(`
      UPDATE direct_conversations SET marketplace_project_id = ? WHERE id = ?
    `).run(project.id, existing.id);
  } else {
    db.prepare(`
      INSERT INTO direct_conversations (admin_id, user_id, conversation_type, marketplace_project_id)
      VALUES (?, ?, 'marketplace', ?)
    `).run(req.user.id, project.owner_id, project.id);
  }
  const conversation = db.prepare(`
    SELECT id FROM direct_conversations WHERE admin_id = ? AND user_id = ?
  `).get(req.user.id, project.owner_id);
  createNotification(
    project.owner_id,
    req.user.id,
    "marketplace_inquiry",
    "conversation",
    conversation.id,
    `asked about your marketplace project “${project.title}”`
  );
  res.status(200).json({ conversationId: conversation.id });
});

app.get("/api/messages/direct", auth, (req, res) => {
  const conversations = db.prepare(`
    SELECT c.id, c.created_at, c.admin_id, c.user_id, c.conversation_type,
      listing.title AS marketplace_title,
      admin.name AS admin_name, admin.role AS admin_role, admin.is_admin AS admin_is_admin,
      admin.avatar_mime AS admin_avatar_mime,
      member.name AS user_name, member.role AS user_role, member.is_admin AS user_is_admin,
      member.avatar_mime AS user_avatar_mime,
      (SELECT CASE
        WHEN m.deleted_at IS NOT NULL THEN 'Message deleted'
        WHEN m.voice_mime IS NOT NULL AND m.body = '' THEN 'Voice message'
        WHEN m.voice_mime IS NOT NULL THEN 'Voice message · ' || m.body
        WHEN m.image_mime IS NOT NULL AND m.body = '' THEN 'Photo'
        WHEN m.image_mime IS NOT NULL THEN 'Photo · ' || m.body
        ELSE m.body END
        FROM direct_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1
      ) AS last_message,
      COALESCE(
        (SELECT m.created_at FROM direct_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1),
        c.created_at
      ) AS last_activity
    FROM direct_conversations c
    JOIN users admin ON admin.id = c.admin_id
    JOIN users member ON member.id = c.user_id
    LEFT JOIN developer_projects listing ON listing.id = c.marketplace_project_id
    WHERE c.admin_id = ? OR c.user_id = ?
    ORDER BY last_activity DESC, c.id DESC
    LIMIT 200
  `).all(req.user.id, req.user.id);
  res.json({
    conversations: conversations.map((item) => {
      const currentIsFirstParticipant = item.admin_id === req.user.id;
      const peerId = currentIsFirstParticipant ? item.user_id : item.admin_id;
      const peerAvatarMime = currentIsFirstParticipant ? item.user_avatar_mime : item.admin_avatar_mime;
      const peerRole = currentIsFirstParticipant
        ? (item.user_is_admin ? "admin" : item.user_role)
        : (item.admin_is_admin ? "admin" : item.admin_role);
      return {
        id: item.id,
        name: currentIsFirstParticipant ? item.user_name : item.admin_name,
        role: peerRole,
        kind: item.conversation_type,
        listingTitle: item.marketplace_title,
        avatarUrl: peerAvatarMime ? `/api/users/${peerId}/avatar` : null,
        lastMessage: item.last_message || "Start a conversation",
        lastActivity: item.last_activity
      };
    })
  });
});

function directMessageView(row) {
  const deleted = Boolean(row.deleted_at);
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    senderName: row.sender_name,
    body: deleted ? "" : row.body,
    imageUrl: !deleted && row.image_mime
      ? `/api/messages/direct/${row.conversation_id}/messages/${row.id}/image`
      : null,
    audioUrl: !deleted && row.voice_mime
      ? `/api/messages/direct/${row.conversation_id}/messages/${row.id}/audio`
      : null,
    deletedAt: row.deleted_at,
    createdAt: row.created_at
  };
}

app.get("/api/messages/direct/:id", auth, (req, res) => {
  const conversation = directConversationMember(Number(req.params.id), req.user.id);
  if (!conversation) return res.status(403).json({ error: "You cannot access this conversation." });
  const peer = db.prepare("SELECT id, name, role, is_admin FROM users WHERE id = ?")
    .get(conversation.admin_id === req.user.id ? conversation.user_id : conversation.admin_id);
  const listing = conversation.marketplace_project_id
    ? db.prepare("SELECT title, price, project_url FROM developer_projects WHERE id = ?")
      .get(conversation.marketplace_project_id)
    : null;
  const rows = db.prepare(`
    SELECT m.id, m.conversation_id, m.sender_id, m.body, m.image_mime, m.voice_mime, m.deleted_at, m.created_at,
      u.name AS sender_name
    FROM direct_messages m JOIN users u ON u.id = m.sender_id
    WHERE m.conversation_id = ? ORDER BY m.id DESC LIMIT 200
  `).all(conversation.id).reverse();
  res.json({
    conversation: {
      id: conversation.id,
      name: peer.name,
      role: peer.is_admin ? "admin" : peer.role,
      kind: conversation.conversation_type,
      listingTitle: listing ? listing.title : null,
      listingPrice: listing ? listing.price : null,
      listingUrl: listing ? listing.project_url : null
    },
    messages: rows.map(directMessageView)
  });
});

app.get("/api/messages/direct/:id/messages/:messageId/image", auth, (req, res) => {
  const conversation = directConversationMember(Number(req.params.id), req.user.id);
  if (!conversation) return res.sendStatus(403);
  const row = db.prepare(`
    SELECT image_data, image_mime FROM direct_messages
    WHERE id = ? AND conversation_id = ? AND deleted_at IS NULL
  `).get(Number(req.params.messageId), conversation.id);
  if (!row || !row.image_data) return res.sendStatus(404);
  sendImage(res, { data: row.image_data, mime: row.image_mime });
});

app.get("/api/messages/direct/:id/messages/:messageId/audio", auth, (req, res) => {
  const conversation = directConversationMember(Number(req.params.id), req.user.id);
  if (!conversation) return res.sendStatus(403);
  const row = db.prepare(`
    SELECT voice_data, voice_mime FROM direct_messages
    WHERE id = ? AND conversation_id = ? AND deleted_at IS NULL
  `).get(Number(req.params.messageId), conversation.id);
  if (!row || !row.voice_data) return res.sendStatus(404);
  sendAudio(res, { data: row.voice_data, mime: row.voice_mime });
});

app.post("/api/messages/direct/:id", auth, (req, res, next) => {
  const conversation = directConversationMember(Number(req.params.id), req.user.id);
  if (!conversation) return res.status(403).json({ error: "You cannot access this conversation." });
  const recipientId = conversation.admin_id === req.user.id ? conversation.user_id : conversation.admin_id;
  const recipient = db.prepare("SELECT is_active FROM users WHERE id = ?").get(recipientId);
  if (!recipient || !recipient.is_active) {
    return res.status(409).json({ error: "Messages cannot be sent to a disabled account." });
  }
  next();
}, receiveImage, (req, res) => {
  const conversation = directConversationMember(Number(req.params.id), req.user.id);
  if (!conversation) return res.status(403).json({ error: "You cannot access this conversation." });
  const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
  if (body.length > 2000) return res.status(400).json({ error: "Messages are limited to 2,000 characters." });
  const imageMime = validateImage(req.file);
  if (imageMime === false) return res.status(400).json({ error: "The uploaded file is not a supported image." });
  if (!body && !req.file) return res.status(400).json({ error: "Write a message or attach an image." });
  const result = db.prepare(`
    INSERT INTO direct_messages (conversation_id, sender_id, body, image_data, image_mime)
    VALUES (?, ?, ?, ?, ?)
  `).run(conversation.id, req.user.id, body, req.file ? req.file.buffer : null, imageMime);
  const row = db.prepare(`
    SELECT m.id, m.conversation_id, m.sender_id, m.body, m.image_mime, m.voice_mime, m.deleted_at, m.created_at,
      u.name AS sender_name
    FROM direct_messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?
  `).get(result.lastInsertRowid);
  const message = directMessageView(row);
  io.to(conversationRoom(conversation.id)).emit("new-direct-message", message);
  res.status(201).json({ message });
});

app.post("/api/messages/direct/:id/voice", auth, (req, res, next) => {
  const conversation = directConversationMember(Number(req.params.id), req.user.id);
  if (!conversation) return res.status(403).json({ error: "You cannot access this conversation." });
  const recipientId = conversation.admin_id === req.user.id ? conversation.user_id : conversation.admin_id;
  const recipient = db.prepare("SELECT is_active FROM users WHERE id = ?").get(recipientId);
  if (!recipient || !recipient.is_active) {
    return res.status(409).json({ error: "Voice notes cannot be sent to a disabled account." });
  }
  next();
}, receiveAudio, (req, res) => {
  const conversation = directConversationMember(Number(req.params.id), req.user.id);
  if (!conversation) return res.status(403).json({ error: "You cannot access this conversation." });
  const voiceMime = validateAudio(req.file);
  if (voiceMime === false) return res.status(400).json({ error: "The uploaded file is not a supported voice recording." });
  if (!req.file) return res.status(400).json({ error: "Record a voice note before sending." });
  const result = db.prepare(`
    INSERT INTO direct_messages (conversation_id, sender_id, body, voice_data, voice_mime)
    VALUES (?, ?, '', ?, ?)
  `).run(conversation.id, req.user.id, req.file.buffer, voiceMime);
  const row = db.prepare(`
    SELECT m.id, m.conversation_id, m.sender_id, m.body, m.image_mime, m.voice_mime, m.deleted_at, m.created_at,
      u.name AS sender_name
    FROM direct_messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?
  `).get(result.lastInsertRowid);
  const message = directMessageView(row);
  io.to(conversationRoom(conversation.id)).emit("new-direct-message", message);
  res.status(201).json({ message });
});

app.delete("/api/messages/direct/:id/messages/:messageId", auth, (req, res) => {
  const conversation = directConversationMember(Number(req.params.id), req.user.id);
  if (!conversation) return res.status(403).json({ error: "You cannot access this conversation." });
  const message = db.prepare(`
    SELECT id, conversation_id, sender_id, deleted_at
    FROM direct_messages WHERE id = ? AND conversation_id = ?
  `).get(Number(req.params.messageId), conversation.id);
  if (!message) return res.status(404).json({ error: "Message not found." });
  if (message.sender_id !== req.user.id) return res.status(403).json({ error: "You can only delete messages you sent." });
  if (!message.deleted_at) {
    db.prepare(`
      UPDATE direct_messages SET body = '', image_data = NULL, image_mime = NULL, voice_data = NULL, voice_mime = NULL,
        deleted_at = CURRENT_TIMESTAMP WHERE id = ?
    `).run(message.id);
  }
  const deleted = db.prepare(`
    SELECT m.id, m.conversation_id, m.sender_id, m.body, m.image_mime, m.voice_mime, m.deleted_at,
      m.created_at, u.name AS sender_name
    FROM direct_messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?
  `).get(message.id);
  const view = directMessageView(deleted);
  io.to(conversationRoom(conversation.id)).emit("direct-message-deleted", view);
  res.json({ message: view });
});

function safeFeedPost(row) {
  const removed = Boolean(row.deleted_at);
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    role: row.role,
    avatarUrl: row.avatar_mime ? `/api/users/${row.user_id}/avatar` : null,
    body: removed ? "" : row.body,
    projectUrl: removed ? null : row.project_url,
    category: row.category || "Update",
    imageUrl: !removed && row.image_mime ? `/api/feed/posts/${row.id}/image` : null,
    reactionCount: Number(row.reaction_count || 0),
    commentCount: Number(row.comment_count || 0),
    myReaction: row.my_reaction || null,
    isSaved: Boolean(row.is_saved),
    deletedAt: row.deleted_at,
    createdAt: row.created_at
  };
}

const feedPostSelect = `
  SELECT p.id, p.user_id, p.body, p.project_url, p.category, p.image_mime,
    p.deleted_at, p.created_at, u.name, u.role, u.avatar_mime,
    (SELECT COUNT(*) FROM post_reactions r WHERE r.post_id = p.id) AS reaction_count,
    (SELECT COUNT(*) FROM post_comments c WHERE c.post_id = p.id AND c.deleted_at IS NULL) AS comment_count,
    (SELECT r.reaction FROM post_reactions r WHERE r.post_id = p.id AND r.user_id = ?) AS my_reaction,
    EXISTS(SELECT 1 FROM saved_posts s WHERE s.post_id = p.id AND s.user_id = ?) AS is_saved
  FROM feed_posts p JOIN users u ON u.id = p.user_id
`;

app.get("/api/feed/posts", auth, (req, res) => {
  const page = positivePage(req.query.page);
  const limit = 30;
  const offset = (page - 1) * limit;
  const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
  const category = typeof req.query.category === "string" ? req.query.category : "";
  if (category && !FEED_CATEGORIES.includes(category)) {
    return res.status(400).json({ error: "Choose a supported feed category." });
  }
  const conditions = ["p.deleted_at IS NULL", "u.is_active = 1"];
  const values = [];
  if (search) {
    const like = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
    conditions.push("(p.body LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\')");
    values.push(like, like);
  }
  if (category) {
    conditions.push("p.category = ?");
    values.push(category);
  }
  const where = `WHERE ${conditions.join(" AND ")}`;
  const total = db.prepare(`
    SELECT COUNT(*) AS count FROM feed_posts p JOIN users u ON u.id = p.user_id ${where}
  `).get(...values).count;
  const rows = db.prepare(`
    ${feedPostSelect} ${where}
    ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?
  `).all(req.user.id, req.user.id, ...values, limit, offset);
  res.json({ posts: rows.map(safeFeedPost), page, limit, total });
});

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 4, fieldSize: 4096, parts: 5 },
  fileFilter(req, file, callback) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      return callback(new Error("Images must be JPEG, PNG, or WebP. Videos are not supported."));
    }
    callback(null, true);
  }
}).single("image");

function receiveImage(req, res, next) {
  imageUpload(req, res, (error) => {
    if (error instanceof multer.MulterError) {
      return res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400)
        .json({ error: "Image upload was rejected. Images must be no larger than 2 MB." });
    }
    if (error) return res.status(400).json({ error: error.message || "Image upload was rejected." });
    next();
  });
}

function validateImage(file) {
  if (!file) return null;
  const mime = avatarMimeFromBuffer(file.buffer);
  return mime && mime === file.mimetype ? mime : false;
}

app.post("/api/feed/posts", auth, receiveImage, (req, res) => {
  const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
  const projectUrlInput = typeof req.body?.projectUrl === "string" ? req.body.projectUrl.trim() : "";
  const category = typeof req.body?.category === "string" ? req.body.category : "Update";
  if (body.length > 2000 || projectUrlInput.length > 2048) {
    return res.status(400).json({ error: "Post text must be at most 2,000 characters and links at most 2,048 characters." });
  }
  if (!FEED_CATEGORIES.includes(category)) return res.status(400).json({ error: "Choose a supported post category." });
  let projectUrl = null;
  if (projectUrlInput) {
    try {
      const url = new URL(projectUrlInput);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
        throw new Error("unsupported project URL");
      }
      projectUrl = url.href;
    } catch {
      return res.status(400).json({ error: "Project links must be valid HTTP or HTTPS URLs without embedded credentials." });
    }
  }
  const imageMime = validateImage(req.file);
  if (imageMime === false) return res.status(400).json({ error: "The uploaded file is not a supported image." });
  if (!body && !projectUrl && !req.file) {
    return res.status(400).json({ error: "Add some text, a project link, or an image." });
  }
  const result = db.prepare(`
    INSERT INTO feed_posts (user_id, body, project_url, category, image_data, image_mime)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(req.user.id, body, projectUrl, category, req.file ? req.file.buffer : null, imageMime);
  const row = db.prepare(`${feedPostSelect} WHERE p.id = ?`)
    .get(req.user.id, req.user.id, result.lastInsertRowid);
  res.status(201).json({ post: safeFeedPost(row) });
});

app.get("/api/feed/posts/:id/image", auth, (req, res) => {
  const row = db.prepare(`
    SELECT p.image_data, p.image_mime FROM feed_posts p JOIN users u ON u.id = p.user_id
    WHERE p.id = ? AND p.deleted_at IS NULL AND u.is_active = 1
  `).get(Number(req.params.id));
  if (!row || !row.image_data) return res.sendStatus(404);
  sendImage(res, { data: row.image_data, mime: row.image_mime });
});

app.post("/api/feed/posts/:id/reaction", auth, (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare(`
    SELECT p.id, p.user_id, p.category FROM feed_posts p JOIN users u ON u.id = p.user_id
    WHERE p.id = ? AND p.deleted_at IS NULL AND u.is_active = 1
  `).get(postId);
  if (!post) return res.status(404).json({ error: "Post not found." });
  const reaction = req.body && req.body.reaction || "like";
  if (!["like", "insightful", "celebrate"].includes(reaction)) {
    return res.status(400).json({ error: "Choose a supported reaction." });
  }
  const existing = db.prepare("SELECT reaction FROM post_reactions WHERE post_id = ? AND user_id = ?").get(postId, req.user.id);
  db.prepare(`
    INSERT INTO post_reactions (post_id, user_id, reaction) VALUES (?, ?, ?)
    ON CONFLICT(post_id, user_id) DO UPDATE SET reaction = excluded.reaction
  `).run(postId, req.user.id, reaction);
  if (!existing) createNotification(post.user_id, req.user.id, "post_reaction", "post", postId, `reacted to your ${post.category || "community"} post`);
  const counts = db.prepare(`
    SELECT COUNT(*) AS reactionCount FROM post_reactions WHERE post_id = ?
  `).get(postId);
  res.json({ reaction, reactionCount: counts.reactionCount });
});

app.delete("/api/feed/posts/:id/reaction", auth, (req, res) => {
  const postId = Number(req.params.id);
  db.prepare("DELETE FROM post_reactions WHERE post_id = ? AND user_id = ?").run(postId, req.user.id);
  const counts = db.prepare("SELECT COUNT(*) AS reactionCount FROM post_reactions WHERE post_id = ?").get(postId);
  res.json({ reaction: null, reactionCount: counts.reactionCount });
});

app.get("/api/feed/posts/:id/comments", auth, (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare("SELECT id FROM feed_posts WHERE id = ? AND deleted_at IS NULL").get(postId);
  if (!post) return res.status(404).json({ error: "Post not found." });
  const comments = db.prepare(`
    SELECT c.id, c.post_id AS postId, c.parent_id AS parentId, c.user_id AS userId,
      c.body, c.deleted_at AS deletedAt, c.created_at AS createdAt,
      u.name, u.role, u.avatar_mime AS avatarMime
    FROM post_comments c JOIN users u ON u.id = c.user_id
    WHERE c.post_id = ? ORDER BY c.created_at, c.id LIMIT 100
  `).all(postId).map((comment) => ({
    ...comment,
    body: comment.deletedAt ? "" : comment.body,
    avatarUrl: comment.avatarMime ? `/api/users/${comment.userId}/avatar` : null
  }));
  res.json({ comments });
});

app.post("/api/feed/posts/:id/comments", auth, (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare(`
    SELECT p.id, p.user_id FROM feed_posts p JOIN users u ON u.id = p.user_id
    WHERE p.id = ? AND p.deleted_at IS NULL AND u.is_active = 1
  `).get(postId);
  if (!post) return res.status(404).json({ error: "Post not found." });
  const body = typeof (req.body && req.body.body) === "string" ? req.body.body.trim() : "";
  const parentId = req.body && req.body.parentId ? Number(req.body.parentId) : null;
  if (!body || body.length > 1000) return res.status(400).json({ error: "Comments must be between 1 and 1,000 characters." });
  let parent = null;
  if (parentId !== null) {
    if (!Number.isSafeInteger(parentId)) return res.status(400).json({ error: "Choose a valid comment to reply to." });
    parent = db.prepare("SELECT id, user_id FROM post_comments WHERE id = ? AND post_id = ? AND deleted_at IS NULL").get(parentId, postId);
    if (!parent) return res.status(404).json({ error: "The comment you replied to no longer exists." });
  }
  const result = db.prepare(`
    INSERT INTO post_comments (post_id, user_id, parent_id, body) VALUES (?, ?, ?, ?)
  `).run(postId, req.user.id, parentId, body);
  createNotification(post.user_id, req.user.id, "post_comment", "post", postId, "commented on your post");
  if (parent) createNotification(parent.user_id, req.user.id, "comment_reply", "post", postId, "replied to your comment");
  const comment = db.prepare(`
    SELECT c.id, c.post_id AS postId, c.parent_id AS parentId, c.user_id AS userId,
      c.body, c.created_at AS createdAt, u.name, u.role, u.avatar_mime AS avatarMime
    FROM post_comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?
  `).get(result.lastInsertRowid);
  res.status(201).json({
    comment: { ...comment, avatarUrl: comment.avatarMime ? `/api/users/${comment.userId}/avatar` : null }
  });
});

app.delete("/api/feed/posts/:postId/comments/:commentId", auth, (req, res) => {
  const commentId = Number(req.params.commentId);
  const comment = db.prepare("SELECT id, user_id, deleted_at FROM post_comments WHERE id = ? AND post_id = ?")
    .get(commentId, Number(req.params.postId));
  if (!comment) return res.status(404).json({ error: "Comment not found." });
  if (comment.user_id !== req.user.id && !req.user.isAdmin) return res.status(403).json({ error: "You can only remove your own comment." });
  if (!comment.deleted_at) {
    db.prepare("UPDATE post_comments SET body = '', deleted_at = CURRENT_TIMESTAMP WHERE id = ?").run(commentId);
  }
  res.json({ ok: true });
});

app.post("/api/feed/posts/:id/save", auth, (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare("SELECT id FROM feed_posts WHERE id = ? AND deleted_at IS NULL").get(postId);
  if (!post) return res.status(404).json({ error: "Post not found." });
  db.prepare("INSERT INTO saved_posts (user_id, post_id) VALUES (?, ?) ON CONFLICT DO NOTHING")
    .run(req.user.id, postId);
  res.json({ saved: true });
});

app.delete("/api/feed/posts/:id/save", auth, (req, res) => {
  db.prepare("DELETE FROM saved_posts WHERE user_id = ? AND post_id = ?").run(req.user.id, Number(req.params.id));
  res.json({ saved: false });
});

app.get("/api/me/saved-posts", auth, (req, res) => {
  const rows = db.prepare(`
    ${feedPostSelect}
    JOIN saved_posts s ON s.post_id = p.id AND s.user_id = ?
    WHERE p.deleted_at IS NULL AND u.is_active = 1
    ORDER BY s.created_at DESC LIMIT 100
  `).all(req.user.id, req.user.id, req.user.id);
  res.json({ posts: rows.map(safeFeedPost) });
});

app.get("/api/notifications", auth, (req, res) => {
  const unreadCount = db.prepare("SELECT COUNT(*) AS count FROM notifications WHERE recipient_id = ? AND read_at IS NULL")
    .get(req.user.id).count;
  if (req.query.summary === "1") return res.json({ unreadCount });
  const notifications = db.prepare(`
    SELECT n.id, n.type, n.entity_type AS entityType, n.entity_id AS entityId,
      n.body, n.read_at AS readAt, n.created_at AS createdAt,
      u.id AS actorId, u.name AS actorName, u.avatar_mime AS actorAvatarMime
    FROM notifications n LEFT JOIN users u ON u.id = n.actor_id
    WHERE n.recipient_id = ? ORDER BY n.created_at DESC, n.id DESC LIMIT 50
  `).all(req.user.id).map((item) => ({
    ...item,
    actorAvatarUrl: item.actorAvatarMime ? `/api/users/${item.actorId}/avatar` : null
  }));
  res.json({ notifications, unreadCount });
});

app.post("/api/notifications/:id/read", auth, (req, res) => {
  const result = db.prepare(`
    UPDATE notifications SET read_at = CURRENT_TIMESTAMP
    WHERE id = ? AND recipient_id = ? AND read_at IS NULL
  `).run(Number(req.params.id), req.user.id);
  if (!result.changes) {
    const exists = db.prepare("SELECT 1 FROM notifications WHERE id = ? AND recipient_id = ?")
      .get(Number(req.params.id), req.user.id);
    if (!exists) return res.status(404).json({ error: "Notification not found." });
  }
  res.json({ ok: true });
});

app.post("/api/notifications/read-all", auth, (req, res) => {
  db.prepare("UPDATE notifications SET read_at = CURRENT_TIMESTAMP WHERE recipient_id = ? AND read_at IS NULL")
    .run(req.user.id);
  res.json({ ok: true });
});

app.post("/api/members/:id/follow", auth, (req, res) => {
  const memberId = Number(req.params.id);
  if (!Number.isSafeInteger(memberId) || memberId === req.user.id) return res.status(400).json({ error: "Choose another member to follow." });
  const member = db.prepare("SELECT id, is_active FROM users WHERE id = ? AND email_verified = 1").get(memberId);
  if (!member || !member.is_active) return res.status(404).json({ error: "Member not found." });
  const result = db.prepare("INSERT INTO member_follows (follower_id, followed_id) VALUES (?, ?) ON CONFLICT DO NOTHING")
    .run(req.user.id, memberId);
  if (result.changes) createNotification(memberId, req.user.id, "member_follow", "member", req.user.id, "started following you");
  res.json({ following: true });
});

app.delete("/api/members/:id/follow", auth, (req, res) => {
  db.prepare("DELETE FROM member_follows WHERE follower_id = ? AND followed_id = ?")
    .run(req.user.id, Number(req.params.id));
  res.json({ following: false });
});

app.get("/api/members/recommended", auth, (req, res) => {
  const members = db.prepare(`
    SELECT u.id, u.name, u.role, u.headline, u.skills, u.avatar_mime,
      EXISTS(SELECT 1 FROM member_follows f WHERE f.follower_id = ? AND f.followed_id = u.id) AS followed_by_me,
      (SELECT COUNT(*) FROM member_follows f WHERE f.followed_id = u.id) AS followerCount,
      COALESCE((SELECT ROUND(AVG(r.rating), 1) FROM project_reviews r WHERE r.reviewee_id = u.id), 0) AS averageRating
    FROM users u
    WHERE u.id <> ? AND u.is_active = 1 AND u.email_verified = 1
    ORDER BY averageRating DESC, followerCount DESC, u.created_at DESC LIMIT 8
  `).all(req.user.id, req.user.id).map((member) => ({
    ...member,
    avatarUrl: member.avatar_mime ? `/api/users/${member.id}/avatar` : null,
    followedByMe: Boolean(member.followed_by_me),
    skills: member.skills ? member.skills.split(",").map((skill) => skill.trim()).filter(Boolean).slice(0, 3) : []
  }));
  res.json({ members });
});

app.get("/api/members/:id", auth, (req, res) => {
  const memberId = Number(req.params.id);
  const member = db.prepare(`
    SELECT id, name, role, bio, skills, headline, portfolio_url, avatar_mime, created_at
    FROM users WHERE id = ? AND is_active = 1 AND email_verified = 1
  `).get(memberId);
  if (!member) return res.status(404).json({ error: "Member not found." });
  const stats = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM member_follows WHERE followed_id = ?) AS followers,
      (SELECT COUNT(*) FROM member_follows WHERE follower_id = ?) AS following,
      (SELECT COUNT(*) FROM projects WHERE assigned_programmer_id = ? AND completed_at IS NOT NULL) AS completedProjects,
      (SELECT COUNT(*) FROM project_reviews WHERE reviewee_id = ?) AS reviewCount,
      COALESCE((SELECT ROUND(AVG(rating), 1) FROM project_reviews WHERE reviewee_id = ?), 0) AS averageRating
  `).get(memberId, memberId, memberId, memberId, memberId);
  const followedByMe = Boolean(db.prepare("SELECT 1 FROM member_follows WHERE follower_id = ? AND followed_id = ?")
    .get(req.user.id, memberId));
  const reviews = db.prepare(`
    SELECT r.rating, r.body, r.created_at AS createdAt, reviewer.name AS reviewerName,
      p.title AS projectTitle
    FROM project_reviews r JOIN users reviewer ON reviewer.id = r.reviewer_id
    JOIN projects p ON p.id = r.project_id
    WHERE r.reviewee_id = ? ORDER BY r.created_at DESC LIMIT 10
  `).all(memberId);
  const posts = db.prepare(`${feedPostSelect}
    WHERE p.user_id = ? AND p.deleted_at IS NULL AND u.is_active = 1
    ORDER BY p.created_at DESC, p.id DESC LIMIT 5
  `).all(req.user.id, req.user.id, memberId).map(safeFeedPost);
  res.json({
    member: {
      ...member,
      avatarUrl: member.avatar_mime ? `/api/users/${member.id}/avatar` : null,
      portfolioUrl: member.portfolio_url,
      skills: member.skills ? member.skills.split(",").map((skill) => skill.trim()).filter(Boolean) : [],
      stats,
      followedByMe
    },
    reviews,
    posts
  });
});

app.get("/api/home/summary", auth, (req, res) => {
  const stats = {
    members: db.prepare("SELECT COUNT(*) AS count FROM users WHERE is_active = 1 AND email_verified = 1").get().count,
    openProjects: db.prepare("SELECT COUNT(*) AS count FROM projects WHERE status = 'open'").get().count,
    communityPosts: db.prepare("SELECT COUNT(*) AS count FROM feed_posts WHERE deleted_at IS NULL").get().count
  };
  const projects = db.prepare(`
    SELECT p.id, p.title, p.description, p.category, p.skills, p.budget,
      p.created_at AS createdAt, u.name AS clientName
    FROM projects p JOIN users u ON u.id = p.client_id
    WHERE p.status = 'open' AND u.is_active = 1
    ORDER BY p.created_at DESC LIMIT 4
  `).all();
  const skillRows = db.prepare("SELECT skills FROM users WHERE is_active = 1 AND email_verified = 1 AND skills <> ''").all();
  const skills = new Map();
  for (const row of skillRows) {
    for (const value of row.skills.split(",")) {
      const skill = value.trim().slice(0, 40);
      if (skill) skills.set(skill, (skills.get(skill) || 0) + 1);
    }
  }
  const trendingSkills = [...skills.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8)
    .map(([name, members]) => ({ name, members }));
  res.json({ stats, projects, trendingSkills });
});

app.get("/api/admin/posts", auth, requireAdmin, (req, res) => {
  const page = positivePage(req.query.page);
  const limit = 30;
  const offset = (page - 1) * limit;
  const total = db.prepare("SELECT COUNT(*) AS count FROM feed_posts").get().count;
  const rows = db.prepare(`
    ${feedPostSelect}
    ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?
  `).all(req.user.id, req.user.id, limit, offset);
  res.json({ posts: rows.map(safeFeedPost), page, limit, total });
});

app.delete("/api/feed/posts/:id", auth, (req, res) => {
  const post = db.prepare("SELECT id, user_id, deleted_at FROM feed_posts WHERE id = ?").get(Number(req.params.id));
  if (!post) return res.status(404).json({ error: "Post not found." });
  if (post.user_id !== req.user.id && !req.user.isAdmin) {
    return res.status(403).json({ error: "You can only remove your own post." });
  }
  if (!post.deleted_at) {
    db.prepare(`
      UPDATE feed_posts SET body = '', project_url = NULL, image_data = NULL, image_mime = NULL,
        deleted_at = CURRENT_TIMESTAMP WHERE id = ?
    `).run(post.id);
  }
  res.json({ ok: true });
});

app.get("/api/projects", auth, requireRole("client", "programmer"), (req, res) => {
  let rows;
  if (req.user.role === "client") {
    rows = db.prepare(`
      SELECT p.*, u.name AS client_name, assigned.name AS programmer_name,
        (SELECT COUNT(*) FROM interests i WHERE i.project_id = p.id) AS interest_count,
        EXISTS(SELECT 1 FROM project_reviews r WHERE r.project_id = p.id AND r.reviewer_id = ?) AS has_review
      FROM projects p JOIN users u ON u.id = p.client_id
      LEFT JOIN users assigned ON assigned.id = p.assigned_programmer_id
      WHERE p.client_id = ? ORDER BY p.created_at DESC
    `).all(req.user.id, req.user.id);
  } else {
    rows = db.prepare(`
      SELECT p.*, u.name AS client_name,
        (SELECT COUNT(*) FROM interests i WHERE i.project_id = p.id) AS interest_count,
        EXISTS(SELECT 1 FROM interests i WHERE i.project_id = p.id AND i.programmer_id = ?) AS has_interest
      FROM projects p JOIN users u ON u.id = p.client_id
      WHERE p.status = 'open' OR p.assigned_programmer_id = ?
      ORDER BY p.created_at DESC
    `).all(req.user.id, req.user.id);
  }
  res.json({ projects: rows });
});

app.post("/api/projects", auth, requireRole("client"), (req, res) => {
  const { title, description, budget = "", skills = "", category = "Other" } = req.body || {};
  if (!title || !description || String(title).trim().length > 100 || String(description).trim().length > 3000) {
    return res.status(400).json({ error: "Add a project title and description (maximum 3,000 characters)." });
  }
  if (String(budget).length > 60 || String(skills).length > 200) {
    return res.status(400).json({ error: "Budget or skills field is too long." });
  }
  if (!PROJECT_CATEGORIES.includes(category)) {
    return res.status(400).json({ error: "Choose a supported project category." });
  }
  const result = db.prepare(`
    INSERT INTO projects (client_id, title, description, budget, skills, category)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(req.user.id, String(title).trim(), String(description).trim(), String(budget).trim(), String(skills).trim(), category);
  res.status(201).json({ project: projectById(result.lastInsertRowid) });
});

app.get("/api/projects/:id/interests", auth, requireRole("client"), (req, res) => {
  const project = db.prepare("SELECT id, client_id FROM projects WHERE id = ?").get(req.params.id);
  if (!project) return res.status(404).json({ error: "Project not found." });
  if (project.client_id !== req.user.id) return res.status(403).json({ error: "This project belongs to another client." });
  const interests = db.prepare(`
    SELECT i.created_at, u.id, u.name, u.email, u.bio, u.skills, u.avatar_mime
    FROM interests i JOIN users u ON u.id = i.programmer_id
    WHERE i.project_id = ? ORDER BY i.created_at ASC
  `).all(req.params.id).map((person) => ({
    ...person,
    avatarUrl: person.avatar_mime ? `/api/users/${person.id}/avatar` : null
  }));
  res.json({ interests });
});

app.post("/api/projects/:id/interest", auth, requireRole("programmer"), (req, res) => {
  const project = db.prepare("SELECT id, client_id, status FROM projects WHERE id = ?").get(req.params.id);
  if (!project) return res.status(404).json({ error: "Project not found." });
  if (project.status !== "open") return res.status(409).json({ error: "This project is no longer open." });
  try {
    db.prepare("INSERT INTO interests (project_id, programmer_id) VALUES (?, ?)").run(project.id, req.user.id);
    createNotification(project.client_id, req.user.id, "project_interest", "project", project.id, "expressed interest in your project");
    res.status(201).json({ ok: true });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_PRIMARYKEY" || error.errcode === 1555) {
      return res.status(409).json({ error: "You have already expressed interest in this project." });
    }
    console.error("Interest submission failed:", error);
    res.status(500).json({ error: "Could not express interest." });
  }
});

app.post("/api/projects/:id/award", auth, requireRole("client"), (req, res) => {
  const project = db.prepare("SELECT id, client_id, status FROM projects WHERE id = ?").get(req.params.id);
  const programmerId = Number(req.body && req.body.programmerId);
  if (!project) return res.status(404).json({ error: "Project not found." });
  if (project.client_id !== req.user.id) return res.status(403).json({ error: "This project belongs to another client." });
  if (project.status !== "open") return res.status(409).json({ error: "This project has already been awarded." });
  const interest = db.prepare("SELECT 1 FROM interests WHERE project_id = ? AND programmer_id = ?").get(project.id, programmerId);
  if (!interest) return res.status(400).json({ error: "Only a programmer who expressed interest can be selected." });
  db.prepare(`
    UPDATE projects SET assigned_programmer_id = ?, status = 'assigned' WHERE id = ?
  `).run(programmerId, project.id);
  createNotification(programmerId, req.user.id, "project_awarded", "project", project.id, "awarded you a project");
  res.json({ project: projectById(project.id) });
});

function projectPartner(project, actorId) {
  return project.client_id === actorId ? project.assigned_programmer_id : project.client_id;
}

app.get("/api/projects/:id/milestones", auth, (req, res) => {
  const projectId = Number(req.params.id);
  if (!assignedMember(projectId, req.user.id)) return res.status(403).json({ error: "You cannot access this project's milestones." });
  const project = db.prepare("SELECT id, status, completed_at FROM projects WHERE id = ?").get(projectId);
  if (project.status !== "assigned") return res.status(409).json({ error: "Milestones are available after a project is awarded." });
  const milestones = db.prepare(`
    SELECT m.id, m.title, m.description, m.status, m.due_date AS dueDate,
      m.created_at AS createdAt, m.updated_at AS updatedAt, u.name AS creatorName
    FROM project_milestones m JOIN users u ON u.id = m.created_by
    WHERE m.project_id = ? ORDER BY m.created_at, m.id
  `).all(projectId);
  res.json({ milestones, completed: Boolean(project.completed_at) });
});

app.post("/api/projects/:id/milestones", auth, (req, res) => {
  const projectId = Number(req.params.id);
  if (!assignedMember(projectId, req.user.id)) return res.status(403).json({ error: "Only project members can add milestones." });
  const project = db.prepare("SELECT id, client_id, assigned_programmer_id, status, completed_at FROM projects WHERE id = ?").get(projectId);
  const { title, description = "", dueDate = "" } = req.body || {};
  if (
    project.status !== "assigned" || project.completed_at || typeof title !== "string" || !title.trim() || title.trim().length > 100 ||
    typeof description !== "string" || description.length > 500 ||
    typeof dueDate !== "string" || (dueDate && (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || Number.isNaN(Date.parse(`${dueDate}T00:00:00Z`))))
  ) {
    return res.status(400).json({ error: "Provide a title, valid optional due date, and description within the limits for an active project." });
  }
  const result = db.prepare(`
    INSERT INTO project_milestones (project_id, created_by, title, description, due_date)
    VALUES (?, ?, ?, ?, ?)
  `).run(projectId, req.user.id, title.trim(), description.trim(), dueDate || null);
  createNotification(projectPartner(project, req.user.id), req.user.id, "milestone_added", "project", projectId, "added a project milestone");
  res.status(201).json({ milestone: db.prepare(`
    SELECT id, title, description, status, due_date AS dueDate,
      created_at AS createdAt, updated_at AS updatedAt FROM project_milestones WHERE id = ?
  `).get(result.lastInsertRowid) });
});

app.patch("/api/projects/:id/milestones/:milestoneId", auth, (req, res) => {
  const projectId = Number(req.params.id);
  if (!assignedMember(projectId, req.user.id)) return res.status(403).json({ error: "Only project members can update milestones." });
  const project = db.prepare("SELECT id, client_id, assigned_programmer_id, status, completed_at FROM projects WHERE id = ?").get(projectId);
  const milestoneId = Number(req.params.milestoneId);
  const status = req.body && req.body.status;
  if (!Number.isSafeInteger(milestoneId) || !["pending", "in_progress", "done"].includes(status)) {
    return res.status(400).json({ error: "Choose a valid milestone status." });
  }
  if (project.status !== "assigned" || project.completed_at) return res.status(409).json({ error: "Only active projects can be changed." });
  const result = db.prepare(`
    UPDATE project_milestones SET status = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND project_id = ?
  `).run(status, milestoneId, projectId);
  if (!result.changes) return res.status(404).json({ error: "Milestone not found." });
  createNotification(projectPartner(project, req.user.id), req.user.id, "milestone_updated", "project", projectId, `updated a milestone to ${status.replace("_", " ")}`);
  res.json({ ok: true });
});

app.post("/api/projects/:id/complete", auth, requireRole("client"), (req, res) => {
  const projectId = Number(req.params.id);
  const project = db.prepare(`
    SELECT id, client_id, assigned_programmer_id, status, completed_at
    FROM projects WHERE id = ?
  `).get(projectId);
  if (!project) return res.status(404).json({ error: "Project not found." });
  if (project.client_id !== req.user.id) return res.status(403).json({ error: "Only the project owner can complete this project." });
  if (project.status !== "assigned") return res.status(409).json({ error: "Only an awarded project can be completed." });
  if (!project.completed_at) {
    db.prepare("UPDATE projects SET completed_at = CURRENT_TIMESTAMP WHERE id = ?").run(projectId);
    createNotification(project.assigned_programmer_id, req.user.id, "project_completed", "project", projectId, "marked your project complete");
  }
  res.json({ project: projectById(projectId) });
});

app.post("/api/projects/:id/reviews", auth, requireRole("client"), (req, res) => {
  const projectId = Number(req.params.id);
  const project = db.prepare(`
    SELECT id, client_id, assigned_programmer_id, completed_at
    FROM projects WHERE id = ?
  `).get(projectId);
  if (!project) return res.status(404).json({ error: "Project not found." });
  if (project.client_id !== req.user.id) return res.status(403).json({ error: "Only the project owner can review the assigned programmer." });
  if (!project.completed_at) return res.status(409).json({ error: "Complete the project before leaving a review." });
  const rating = Number(req.body && req.body.rating);
  const body = typeof (req.body && req.body.body) === "string" ? req.body.body.trim() : "";
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 || body.length > 1000) {
    return res.status(400).json({ error: "Choose a rating from 1 to 5 and keep the review under 1,000 characters." });
  }
  try {
    const result = db.prepare(`
      INSERT INTO project_reviews (project_id, reviewer_id, reviewee_id, rating, body)
      VALUES (?, ?, ?, ?, ?)
    `).run(projectId, req.user.id, project.assigned_programmer_id, rating, body);
    createNotification(project.assigned_programmer_id, req.user.id, "project_review", "project", projectId, "left you a project review");
    res.status(201).json({ review: db.prepare(`
      SELECT id, rating, body, created_at AS createdAt FROM project_reviews WHERE id = ?
    `).get(result.lastInsertRowid) });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE" || error.errcode === 2067) {
      return res.status(409).json({ error: "You have already reviewed this project." });
    }
    console.error("Project review failed:", error);
    res.status(500).json({ error: "Could not save your review." });
  }
});

app.get("/api/projects/:id/messages", auth, (req, res) => {
  if (!assignedMember(req.params.id, req.user.id)) {
    return res.status(403).json({ error: "Project chat is only available to its client and assigned programmer." });
  }
  const messages = db.prepare(`
    SELECT m.id, m.project_id, m.sender_id, m.body, m.image_mime, m.voice_mime, m.deleted_at,
      m.created_at, u.name AS sender_name
    FROM messages m JOIN users u ON u.id = m.sender_id
    WHERE m.project_id = ? ORDER BY m.id ASC LIMIT 200
  `).all(req.params.id).map(projectMessageView);
  res.json({ messages });
});

function projectMessageView(row) {
  const deleted = Boolean(row.deleted_at);
  return {
    id: row.id,
    project_id: row.project_id,
    sender_id: row.sender_id,
    sender_name: row.sender_name,
    body: deleted ? "" : row.body,
    image_url: !deleted && row.image_mime ? `/api/projects/${row.project_id}/messages/${row.id}/image` : null,
    audio_url: !deleted && row.voice_mime ? `/api/projects/${row.project_id}/messages/${row.id}/audio` : null,
    deleted_at: row.deleted_at,
    created_at: row.created_at
  };
}

app.get("/api/projects/:id/messages/:messageId/image", auth, (req, res) => {
  if (!assignedMember(req.params.id, req.user.id)) return res.sendStatus(403);
  const row = db.prepare(`
    SELECT image_data, image_mime FROM messages
    WHERE id = ? AND project_id = ? AND deleted_at IS NULL
  `).get(Number(req.params.messageId), Number(req.params.id));
  if (!row || !row.image_data) return res.sendStatus(404);
  sendImage(res, { data: row.image_data, mime: row.image_mime });
});

app.get("/api/projects/:id/messages/:messageId/audio", auth, (req, res) => {
  if (!assignedMember(req.params.id, req.user.id)) return res.sendStatus(403);
  const row = db.prepare(`
    SELECT voice_data, voice_mime FROM messages
    WHERE id = ? AND project_id = ? AND deleted_at IS NULL
  `).get(Number(req.params.messageId), Number(req.params.id));
  if (!row || !row.voice_data) return res.sendStatus(404);
  sendAudio(res, { data: row.voice_data, mime: row.voice_mime });
});

app.post("/api/projects/:id/messages/voice", auth, (req, res, next) => {
  if (!assignedMember(req.params.id, req.user.id)) {
    return res.status(403).json({ error: "Project chat is only available to its client and assigned programmer." });
  }
  next();
}, receiveAudio, (req, res) => {
  const voiceMime = validateAudio(req.file);
  if (voiceMime === false) return res.status(400).json({ error: "The uploaded file is not a supported voice recording." });
  if (!req.file) return res.status(400).json({ error: "Record a voice note before sending." });
  const projectId = Number(req.params.id);
  const result = db.prepare(`
    INSERT INTO messages (project_id, sender_id, body, voice_data, voice_mime)
    VALUES (?, ?, '', ?, ?)
  `).run(projectId, req.user.id, req.file.buffer, voiceMime);
  const row = db.prepare(`
    SELECT m.id, m.project_id, m.sender_id, m.body, m.image_mime, m.voice_mime, m.deleted_at,
      m.created_at, u.name AS sender_name
    FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?
  `).get(result.lastInsertRowid);
  const message = projectMessageView(row);
  io.to(`project:${projectId}`).emit("new-message", message);
  res.status(201).json({ message });
});

app.post("/api/projects/:id/messages", auth, (req, res, next) => {
  if (!assignedMember(req.params.id, req.user.id)) {
    return res.status(403).json({ error: "Project chat is only available to its client and assigned programmer." });
  }
  next();
}, receiveImage, (req, res) => {
  const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
  if (body.length > 2000) return res.status(400).json({ error: "Messages are limited to 2,000 characters." });
  const imageMime = validateImage(req.file);
  if (imageMime === false) return res.status(400).json({ error: "The uploaded file is not a supported image." });
  if (!body && !req.file) return res.status(400).json({ error: "Write a message or attach an image." });
  const projectId = Number(req.params.id);
  const result = db.prepare(`
    INSERT INTO messages (project_id, sender_id, body, image_data, image_mime)
    VALUES (?, ?, ?, ?, ?)
  `).run(projectId, req.user.id, body, req.file ? req.file.buffer : null, imageMime);
  const row = db.prepare(`
    SELECT m.id, m.project_id, m.sender_id, m.body, m.image_mime, m.voice_mime, m.deleted_at,
      m.created_at, u.name AS sender_name
    FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?
  `).get(result.lastInsertRowid);
  const message = projectMessageView(row);
  io.to(`project:${projectId}`).emit("new-message", message);
  res.status(201).json({ message });
});

app.delete("/api/projects/:id/messages/:messageId", auth, (req, res) => {
  const projectId = Number(req.params.id);
  if (!assignedMember(projectId, req.user.id)) return res.sendStatus(403);
  const message = db.prepare(`
    SELECT id, project_id, sender_id, deleted_at FROM messages WHERE id = ? AND project_id = ?
  `).get(Number(req.params.messageId), projectId);
  if (!message) return res.status(404).json({ error: "Message not found." });
  if (message.sender_id !== req.user.id) return res.status(403).json({ error: "You can only delete messages you sent." });
  if (!message.deleted_at) {
    db.prepare(`
      UPDATE messages SET body = '', image_data = NULL, image_mime = NULL, voice_data = NULL, voice_mime = NULL,
        deleted_at = CURRENT_TIMESTAMP WHERE id = ?
    `).run(message.id);
  }
  const row = db.prepare(`
    SELECT m.id, m.project_id, m.sender_id, m.body, m.image_mime, m.voice_mime, m.deleted_at,
      m.created_at, u.name AS sender_name
    FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?
  `).get(message.id);
  const view = projectMessageView(row);
  io.to(`project:${projectId}`).emit("message-deleted", view);
  res.json({ message: view });
});


function generalMessageView(row) {
  const deleted = Boolean(row.deleted_at);
  return {
    id: row.id,
    senderId: row.sender_id,
    senderName: row.sender_name,
    body: deleted ? "" : row.body,
    imageUrl: !deleted && row.image_mime ? "/api/messages/general/" + row.id + "/image" : null,
    audioUrl: !deleted && row.voice_mime ? "/api/messages/general/" + row.id + "/audio" : null,
    editedAt: row.edited_at,
    deletedAt: row.deleted_at,
    createdAt: row.created_at
  };
}

app.get("/api/messages/general", auth, (req, res) => {
  const rows = db.prepare("SELECT m.id, m.sender_id, m.body, m.image_mime, m.voice_mime, m.edited_at, m.deleted_at, m.created_at, u.name AS sender_name FROM general_messages m JOIN users u ON u.id = m.sender_id ORDER BY m.id DESC LIMIT 200").all().reverse();
  res.json({ messages: rows.map(generalMessageView) });
});

app.get("/api/messages/general/:messageId/image", auth, (req, res) => {
  const row = db.prepare("SELECT image_data, image_mime FROM general_messages WHERE id = ? AND deleted_at IS NULL").get(Number(req.params.messageId));
  if (!row || !row.image_data) return res.sendStatus(404);
  sendImage(res, { data: row.image_data, mime: row.image_mime });
});

app.get("/api/messages/general/:messageId/audio", auth, (req, res) => {
  const row = db.prepare("SELECT voice_data, voice_mime FROM general_messages WHERE id = ? AND deleted_at IS NULL").get(Number(req.params.messageId));
  if (!row || !row.voice_data) return res.sendStatus(404);
  sendAudio(res, { data: row.voice_data, mime: row.voice_mime });
});

app.post("/api/messages/general", auth, authRateLimit(30), receiveImage, (req, res) => {
  const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
  if (body.length > 2000) return res.status(400).json({ error: "Messages are limited to 2,000 characters." });
  const imageMime = validateImage(req.file);
  if (imageMime === false) return res.status(400).json({ error: "The uploaded file is not a supported image." });
  if (!body && !req.file) return res.status(400).json({ error: "Write a message or attach an image." });
  const result = db.prepare("INSERT INTO general_messages (sender_id, body, image_data, image_mime) VALUES (?, ?, ?, ?)").run(req.user.id, body, req.file ? req.file.buffer : null, imageMime);
  const row = db.prepare("SELECT m.id, m.sender_id, m.body, m.image_mime, m.voice_mime, m.edited_at, m.deleted_at, m.created_at, u.name AS sender_name FROM general_messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?").get(result.lastInsertRowid);
  const message = generalMessageView(row);
  io.to("general-chat").emit("new-general-message", message);
  res.status(201).json({ message });
});

app.post("/api/messages/general/voice", auth, authRateLimit(10), receiveAudio, (req, res) => {
  const voiceMime = validateAudio(req.file);
  if (voiceMime === false) return res.status(400).json({ error: "The uploaded file is not a supported voice recording." });
  if (!req.file) return res.status(400).json({ error: "Record a voice note before sending." });
  const result = db.prepare("INSERT INTO general_messages (sender_id, voice_data, voice_mime) VALUES (?, ?, ?)").run(req.user.id, req.file.buffer, voiceMime);
  const row = db.prepare("SELECT m.id, m.sender_id, m.body, m.image_mime, m.voice_mime, m.edited_at, m.deleted_at, m.created_at, u.name AS sender_name FROM general_messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?").get(result.lastInsertRowid);
  const message = generalMessageView(row);
  io.to("general-chat").emit("new-general-message", message);
  res.status(201).json({ message });
});

app.patch("/api/messages/general/:messageId", auth, authRateLimit(30), (req, res) => {
  const messageId = Number(req.params.messageId);
  const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
  if (!Number.isSafeInteger(messageId)) return res.status(400).json({ error: "Invalid message." });
  if (!body || body.length > 2000) return res.status(400).json({ error: "Edited messages must contain 1 to 2,000 characters." });
  const existing = db.prepare("SELECT id, sender_id, deleted_at FROM general_messages WHERE id = ?").get(messageId);
  if (!existing) return res.status(404).json({ error: "Message not found." });
  if (existing.sender_id !== req.user.id) return res.status(403).json({ error: "You can only edit messages you sent." });
  if (existing.deleted_at) return res.status(409).json({ error: "Deleted messages cannot be edited." });
  const update = db.prepare("UPDATE general_messages SET body = ?, edited_at = CURRENT_TIMESTAMP WHERE id = ? AND sender_id = ? AND deleted_at IS NULL").run(body, messageId, req.user.id);
  if (!update.changes) return res.status(409).json({ error: "This message can no longer be edited." });
  const row = db.prepare("SELECT m.id, m.sender_id, m.body, m.image_mime, m.voice_mime, m.edited_at, m.deleted_at, m.created_at, u.name AS sender_name FROM general_messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?").get(messageId);
  const message = generalMessageView(row);
  io.to("general-chat").emit("general-message-updated", message);
  res.json({ message });
});

app.delete("/api/messages/general/:messageId", auth, authRateLimit(30), (req, res) => {
  const messageId = Number(req.params.messageId);
  if (!Number.isSafeInteger(messageId)) return res.status(400).json({ error: "Invalid message." });
  const existing = db.prepare("SELECT id, sender_id, deleted_at FROM general_messages WHERE id = ?").get(messageId);
  if (!existing) return res.status(404).json({ error: "Message not found." });
  if (existing.sender_id !== req.user.id && !req.user.isAdmin) return res.status(403).json({ error: "You can only delete your own messages." });
  if (!existing.deleted_at) db.prepare("UPDATE general_messages SET body = '', image_data = NULL, image_mime = NULL, voice_data = NULL, voice_mime = NULL, deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL").run(messageId);
  const row = db.prepare("SELECT m.id, m.sender_id, m.body, m.image_mime, m.voice_mime, m.edited_at, m.deleted_at, m.created_at, u.name AS sender_name FROM general_messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?").get(messageId);
  const message = generalMessageView(row);
  io.to("general-chat").emit("general-message-deleted", message);
  res.json({ message });
});

const socketAuth = (socket, next) => {
  let claims;
  try {
    const token = cookieValue({ headers: socket.handshake.headers }, SESSION_COOKIE);
    claims = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    return next(new Error("Authentication required."));
  }
  try {
    const user = db.prepare(`
      SELECT id, name, email, role, bio, skills, email_verified, is_admin, is_active,
        token_version, avatar_mime, headline, portfolio_url FROM users WHERE id = ?
    `).get(claims.id);
    if (!user || !user.is_active || !user.email_verified || user.token_version !== claims.tokenVersion) {
      return next(new Error("Authentication required."));
    }
    socket.user = safeUser(user);
    next();
  } catch (error) {
    next(error);
  }
};
io.use(socketAuth);

function chatRoomAccess(socket, payload) {
  if (payload && payload.projectId !== undefined) {
    const projectId = Number(payload.projectId);
    const room = `project:${projectId}`;
    if (Number.isSafeInteger(projectId) && assignedMember(projectId, socket.user.id) && socket.rooms.has(room)) {
      return { room, identity: { projectId }, conversation: null };
    }
  } else if (payload && payload.conversationId !== undefined) {
    const conversationId = Number(payload.conversationId);
    const conversation = directConversationMember(conversationId, socket.user.id);
    const room = conversationRoom(conversationId);
    if (conversation && socket.rooms.has(room)) {
      return { room, identity: { conversationId }, conversation };
    }
  }
  return null;
}

function voiceRoom(socket, payload, callback) {
  const access = chatRoomAccess(socket, payload);
  if (access) return access;
  if (typeof callback === "function") {
    callback({ error: "Voice chat is only available to members of an open project chat or direct conversation." });
  }
  return null;
}

io.on("connection", (socket) => {
  socket.join(userRoom(socket.user.id));

  socket.on("join-project", (projectId, callback) => {
    if (!allowSocketEvent(socket, "join-project", 30, 60 * 1000)) {
      if (typeof callback === "function") callback({ error: "Too many chat join requests. Please wait." });
      return;
    }
    const id = Number(projectId);
    if (!Number.isSafeInteger(id) || !assignedMember(id, socket.user.id)) {
      if (typeof callback === "function") callback({ error: "You are not a member of this project chat." });
      return;
    }
    socket.join(`project:${id}`);
    if (typeof callback === "function") callback({ ok: true });
  });

  socket.on("join-direct-conversation", (conversationId, callback) => {
    if (!allowSocketEvent(socket, "join-direct-conversation", 30, 60 * 1000)) {
      if (typeof callback === "function") callback({ error: "Too many chat join requests. Please wait." });
      return;
    }
    const id = Number(conversationId);
    if (!Number.isSafeInteger(id) || !directConversationMember(id, socket.user.id)) {
      if (typeof callback === "function") callback({ error: "You are not a member of this direct conversation." });
      return;
    }
    socket.join(conversationRoom(id));
    if (typeof callback === "function") callback({ ok: true });
  });

  socket.on("join-general-chat", (callback) => {
    if (!allowSocketEvent(socket, "join-general-chat", 30, 60 * 1000)) {
      if (typeof callback === "function") callback({ error: "Too many chat join requests. Please wait." });
      return;
    }
    socket.join("general-chat");
    if (typeof callback === "function") callback({ ok: true });
  });

  socket.on("chat-typing", (payload) => {
    if (!allowSocketEvent(socket, "chat-typing", 20, 5 * 1000)) return;
    const access = chatRoomAccess(socket, payload);
    if (!access) return;
    const now = Date.now();
    if (now - (socket.data.lastTypingAt || 0) < 300) return;
    socket.data.lastTypingAt = now;
    socket.to(access.room).emit("chat-partner-typing", {
      ...access.identity,
      senderId: socket.user.id,
      senderName: socket.user.name
    });
  });

  socket.on("chat-stop-typing", (payload) => {
    if (!allowSocketEvent(socket, "chat-stop-typing", 20, 5 * 1000)) return;
    const access = chatRoomAccess(socket, payload);
    if (!access) return;
    socket.to(access.room).emit("chat-partner-stopped-typing", {
      ...access.identity,
      senderId: socket.user.id
    });
  });

  socket.on("voice-offer", async (payload, callback) => {
    if (!allowSocketEvent(socket, "voice-offer", 5, 60 * 1000)) {
      if (typeof callback === "function") callback({ error: "Too many call requests. Please wait before trying again." });
      return;
    }
    const access = voiceRoom(socket, payload, callback);
    if (!access) return;
    const offer = payload && payload.offer;
    if (!offer || offer.type !== "offer" || typeof offer.sdp !== "string" || offer.sdp.length > 50000) {
      if (typeof callback === "function") callback({ error: "Invalid voice call offer." });
      return;
    }
    if (access.conversation && access.conversation.admin_id !== socket.user.id) {
      if (typeof callback === "function") callback({ error: "Only the administrator can initiate this voice call." });
      return;
    }
    let participants;
    try {
      participants = await io.in(access.room).fetchSockets();
    } catch (error) {
      console.error("Could not check project voice call participants:", error);
      if (typeof callback === "function") callback({ error: "Could not start the voice call. Please try again." });
      return;
    }
    if (participants.length < 2) {
      if (typeof callback === "function") callback({ error: "The other project member is not connected to chat yet." });
      return;
    }
    socket.voiceRoomInfo = access;
    socket.to(access.room).emit("voice-offer", {
      ...access.identity,
      callerName: socket.user.name,
      offer
    });
    if (typeof callback === "function") callback({ ok: true });
  });

  socket.on("voice-answer", (payload, callback) => {
    if (!allowSocketEvent(socket, "voice-answer", 10, 60 * 1000)) {
      if (typeof callback === "function") callback({ error: "Too many call responses. Please wait." });
      return;
    }
    const access = voiceRoom(socket, payload, callback);
    if (!access) return;
    const answer = payload && payload.answer;
    if (!answer || answer.type !== "answer" || typeof answer.sdp !== "string" || answer.sdp.length > 50000) {
      if (typeof callback === "function") callback({ error: "Invalid voice call answer." });
      return;
    }
    socket.voiceRoomInfo = access;
    socket.to(access.room).emit("voice-answer", { ...access.identity, answer });
    if (typeof callback === "function") callback({ ok: true });
  });

  socket.on("voice-ice-candidate", (payload, callback) => {
    if (!allowSocketEvent(socket, "voice-ice-candidate", 100, 10 * 1000)) {
      if (typeof callback === "function") callback({ error: "Too many call network updates. Please wait." });
      return;
    }
    const access = voiceRoom(socket, payload, callback);
    if (!access) return;
    const candidate = payload && payload.candidate;
    if (!candidate || typeof candidate.candidate !== "string" || candidate.candidate.length > 8192) {
      if (typeof callback === "function") callback({ error: "Invalid voice network candidate." });
      return;
    }
    socket.to(access.room).emit("voice-ice-candidate", {
      ...access.identity,
      candidate
    });
    if (typeof callback === "function") callback({ ok: true });
  });

  socket.on("voice-end", (payload, callback) => {
    if (!allowSocketEvent(socket, "voice-end", 10, 60 * 1000)) {
      if (typeof callback === "function") callback({ error: "Too many call control requests. Please wait." });
      return;
    }
    const access = voiceRoom(socket, payload, callback);
    if (!access) return;
    socket.to(access.room).emit("voice-ended", access.identity);
    socket.voiceRoomInfo = null;
    if (typeof callback === "function") callback({ ok: true });
  });

  socket.on("voice-decline", (payload, callback) => {
    if (!allowSocketEvent(socket, "voice-decline", 10, 60 * 1000)) {
      if (typeof callback === "function") callback({ error: "Too many call control requests. Please wait." });
      return;
    }
    const access = voiceRoom(socket, payload, callback);
    if (!access) return;
    socket.to(access.room).emit("voice-declined", access.identity);
    if (typeof callback === "function") callback({ ok: true });
  });

  socket.on("send-message", (payload, callback) => {
    if (!allowSocketEvent(socket, "send-message", 30, 60 * 1000)) {
      if (typeof callback === "function") callback({ error: "You are sending messages too quickly. Please wait." });
      return;
    }
    const projectId = Number(payload && payload.projectId);
    const body = typeof payload?.body === "string" ? payload.body.trim() : "";
    if (!body || body.length > 2000) {
      if (typeof callback === "function") callback({ error: "Messages must be between 1 and 2,000 characters." });
      return;
    }
    if (!assignedMember(projectId, socket.user.id)) {
      if (typeof callback === "function") callback({ error: "You are not a member of this project chat." });
      return;
    }
    if (!socket.rooms.has(`project:${projectId}`)) {
      if (typeof callback === "function") callback({ error: "Join the project chat before sending messages." });
      return;
    }
    const result = db.prepare("INSERT INTO messages (project_id, sender_id, body) VALUES (?, ?, ?)").run(projectId, socket.user.id, body);
    const message = db.prepare(`
      SELECT m.id, m.project_id, m.sender_id, m.body, m.image_mime, m.voice_mime, m.deleted_at,
        m.created_at, u.name AS sender_name
      FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?
    `).get(result.lastInsertRowid);
    io.to(`project:${projectId}`).emit("new-message", projectMessageView(message));
    if (typeof callback === "function") callback({ ok: true });
  });

  socket.on("disconnect", () => {
    if (socket.voiceRoomInfo) {
      socket.to(socket.voiceRoomInfo.room).emit("voice-ended", socket.voiceRoomInfo.identity);
    }
  });
});

app.get("/logo.jpeg", (req, res) => res.sendFile(path.join(__dirname, "logo.jpeg")));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "Request body must contain valid JSON." });
  }
  if (error?.type === "entity.too.large") {
    return res.status(413).json({ error: "Request body is too large." });
  }
  const status = Number(error?.status || error?.statusCode);
  if (status >= 400 && status < 500) {
    return res.status(status).json({ error: "The request could not be processed." });
  }
  console.error("Unhandled request error:", error instanceof Error ? error.message : "Unknown error");
  res.status(500).json({ error: "Internal server error." });
});
app.use("/api", (req, res) => res.status(404).json({ error: "API endpoint not found." }));
app.get("*", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

httpServer.requestTimeout = 30 * 1000;
httpServer.headersTimeout = 35 * 1000;
httpServer.listen(PORT, () => {
  console.log(`Maxtech Innovate is running at http://localhost:${PORT}`);
});
