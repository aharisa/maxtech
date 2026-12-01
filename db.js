const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const databasePath = process.env.DB_PATH || path.join(__dirname, "data", "maxtech_innovate.sqlite");
fs.mkdirSync(path.dirname(databasePath), { recursive: true });
const db = new DatabaseSync(databasePath);
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('client', 'programmer', 'learner')),
    bio TEXT NOT NULL DEFAULT '',
    skills TEXT NOT NULL DEFAULT '',
    headline TEXT NOT NULL DEFAULT '',
    portfolio_url TEXT NOT NULL DEFAULT '',
    email_verified INTEGER NOT NULL DEFAULT 0,
    email_verification_token_hash TEXT,
    email_verification_expires_at TEXT,
    password_reset_token_hash TEXT,
    password_reset_expires_at TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    is_admin INTEGER NOT NULL DEFAULT 0,
    token_version INTEGER NOT NULL DEFAULT 0,
    avatar_data BLOB,
    avatar_mime TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL REFERENCES users(id),
    assigned_programmer_id INTEGER REFERENCES users(id),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    budget TEXT NOT NULL DEFAULT '',
    skills TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'General',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'assigned')),
    completed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS interests (
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    programmer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (project_id, programmer_id)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    sender_id INTEGER NOT NULL REFERENCES users(id),
    body TEXT NOT NULL,
    image_data BLOB,
    image_mime TEXT,
    voice_data BLOB,
    voice_mime TEXT,
    deleted_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS general_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id INTEGER NOT NULL REFERENCES users(id),
    body TEXT NOT NULL DEFAULT '',
    image_data BLOB,
    image_mime TEXT,
    voice_data BLOB,
    voice_mime TEXT,
    edited_at TEXT,
    deleted_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS feed_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    body TEXT NOT NULL DEFAULT '',
    project_url TEXT,
    category TEXT NOT NULL DEFAULT 'Update',
    image_data BLOB,
    image_mime TEXT,
    deleted_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS developer_projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    project_url TEXT NOT NULL,
    price TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Other',
    skills TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS direct_conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id INTEGER NOT NULL REFERENCES users(id),
    user_id INTEGER NOT NULL REFERENCES users(id),
    conversation_type TEXT NOT NULL DEFAULT 'admin' CHECK (conversation_type IN ('admin', 'marketplace')),
    marketplace_project_id INTEGER REFERENCES developer_projects(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (admin_id, user_id),
    CHECK (admin_id <> user_id)
  );

  CREATE TABLE IF NOT EXISTS direct_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL REFERENCES direct_conversations(id) ON DELETE CASCADE,
    sender_id INTEGER NOT NULL REFERENCES users(id),
    body TEXT NOT NULL DEFAULT '',
    image_data BLOB,
    image_mime TEXT,
    voice_data BLOB,
    voice_mime TEXT,
    deleted_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS member_follows (
    follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    followed_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (follower_id, followed_id),
    CHECK (follower_id <> followed_id)
  );

  CREATE TABLE IF NOT EXISTS post_reactions (
    post_id INTEGER NOT NULL REFERENCES feed_posts(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reaction TEXT NOT NULL DEFAULT 'like' CHECK (reaction IN ('like', 'insightful', 'celebrate')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (post_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS post_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL REFERENCES feed_posts(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parent_id INTEGER REFERENCES post_comments(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    deleted_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS saved_posts (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    post_id INTEGER NOT NULL REFERENCES feed_posts(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, post_id)
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    type TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id INTEGER NOT NULL,
    body TEXT NOT NULL,
    read_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS project_milestones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    created_by INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'done')),
    due_date TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS project_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    reviewer_id INTEGER NOT NULL REFERENCES users(id),
    reviewee_id INTEGER NOT NULL REFERENCES users(id),
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    body TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (project_id, reviewer_id)
  );
`);

const userColumns = new Set(db.prepare("PRAGMA table_info(users)").all().map((column) => column.name));
const migrations = [
  ["email_verified", "INTEGER NOT NULL DEFAULT 1"],
  ["email_verification_token_hash", "TEXT"],
  ["email_verification_expires_at", "TEXT"],
  ["password_reset_token_hash", "TEXT"],
  ["password_reset_expires_at", "TEXT"],
  ["is_active", "INTEGER NOT NULL DEFAULT 1"],
  ["is_deleted", "INTEGER NOT NULL DEFAULT 0"],
  ["is_admin", "INTEGER NOT NULL DEFAULT 0"],
  ["token_version", "INTEGER NOT NULL DEFAULT 0"],
  ["avatar_data", "BLOB"],
  ["avatar_mime", "TEXT"],
  ["headline", "TEXT NOT NULL DEFAULT ''"],
  ["portfolio_url", "TEXT NOT NULL DEFAULT ''"]
];
for (const [column, definition] of migrations) {
  if (!userColumns.has(column)) {
    db.exec(`ALTER TABLE users ADD COLUMN ${column} ${definition}`);
  }
}

const messageColumns = new Set(db.prepare("PRAGMA table_info(messages)").all().map((column) => column.name));
for (const [column, definition] of [
  ["image_data", "BLOB"],
  ["image_mime", "TEXT"],
  ["voice_data", "BLOB"],
  ["voice_mime", "TEXT"],
  ["deleted_at", "TEXT"]
]) {
  if (!messageColumns.has(column)) {
    db.exec(`ALTER TABLE messages ADD COLUMN ${column} ${definition}`);
  }
}

const directMessageColumns = new Set(db.prepare("PRAGMA table_info(direct_messages)").all().map((column) => column.name));
for (const [column, definition] of [
  ["voice_data", "BLOB"],
  ["voice_mime", "TEXT"]
]) {
  if (!directMessageColumns.has(column)) {
    db.exec(`ALTER TABLE direct_messages ADD COLUMN ${column} ${definition}`);
  }
}

const directConversationColumns = new Set(db.prepare("PRAGMA table_info(direct_conversations)").all().map((column) => column.name));
for (const [column, definition] of [
  ["conversation_type", "TEXT NOT NULL DEFAULT 'admin' CHECK (conversation_type IN ('admin', 'marketplace'))"],
  ["marketplace_project_id", "INTEGER REFERENCES developer_projects(id) ON DELETE SET NULL"]
]) {
  if (!directConversationColumns.has(column)) {
    db.exec(`ALTER TABLE direct_conversations ADD COLUMN ${column} ${definition}`);
  }
}

const projectColumns = new Set(db.prepare("PRAGMA table_info(projects)").all().map((column) => column.name));
for (const [column, definition] of [
  ["category", "TEXT NOT NULL DEFAULT 'General'"],
  ["completed_at", "TEXT"]
]) {
  if (!projectColumns.has(column)) {
    db.exec(`ALTER TABLE projects ADD COLUMN ${column} ${definition}`);
  }
}

const feedColumns = new Set(db.prepare("PRAGMA table_info(feed_posts)").all().map((column) => column.name));
if (!feedColumns.has("category")) {
  db.exec("ALTER TABLE feed_posts ADD COLUMN category TEXT NOT NULL DEFAULT 'Update'");
}

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_users_verification_token ON users(email_verification_token_hash);
  CREATE INDEX IF NOT EXISTS idx_users_password_reset_token ON users(password_reset_token_hash);
  CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status);
  CREATE INDEX IF NOT EXISTS idx_developer_projects_active ON developer_projects(is_active, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_developer_projects_owner ON developer_projects(owner_id, is_active, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_feed_posts_created_at ON feed_posts(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_feed_posts_user_id ON feed_posts(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_direct_messages_conversation ON direct_messages(conversation_id, id);
  CREATE INDEX IF NOT EXISTS idx_post_comments_post ON post_comments(post_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_id, read_at, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_project_milestones_project ON project_milestones(project_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_project_reviews_reviewee ON project_reviews(reviewee_id, created_at DESC);
`);

module.exports = db;
