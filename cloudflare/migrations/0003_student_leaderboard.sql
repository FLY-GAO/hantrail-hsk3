-- Names stay in the authenticated database, never in public assets.
CREATE TABLE IF NOT EXISTS student_roster (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  student_code TEXT NOT NULL UNIQUE,
  student_name TEXT NOT NULL CHECK(length(trim(student_name))>0)
);
