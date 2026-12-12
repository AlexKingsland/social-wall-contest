-- Weekly contests. Times are UTC milliseconds; weeks run Monday 00:00 to Sunday 23:59:59 Pacific.
CREATE TABLE weeks (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  slug           TEXT NOT NULL UNIQUE,          -- "week-3"
  number         INTEGER NOT NULL UNIQUE,
  title          TEXT NOT NULL,                 -- the theme, e.g. "Golden hour"
  description    TEXT NOT NULL DEFAULT '',      -- one or two lines under the title
  prize          TEXT NOT NULL DEFAULT '',      -- "$50"
  starts_at      INTEGER NOT NULL,
  ends_at        INTEGER NOT NULL,
  winner_post_id INTEGER,
  winner_paid    INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL
);
CREATE INDEX weeks_starts ON weeks (starts_at);

CREATE TABLE posts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id   TEXT NOT NULL UNIQUE,
  week_id     INTEGER NOT NULL REFERENCES weeks (id),
  username    TEXT NOT NULL,
  ig_handle   TEXT NOT NULL,                    -- lowercase, no @
  caption     TEXT NOT NULL DEFAULT '',
  image_key   TEXT NOT NULL,
  thumb_key   TEXT NOT NULL,
  width       INTEGER,
  height      INTEGER,
  status      TEXT NOT NULL DEFAULT 'pending',  -- pending | approved | hidden
  votes       INTEGER NOT NULL DEFAULT 0,
  device_id   TEXT NOT NULL,
  ip_hash     TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  reviewed_at INTEGER
);
-- One entry per person per week: by Instagram handle and by device
CREATE UNIQUE INDEX posts_week_handle ON posts (week_id, ig_handle);
CREATE UNIQUE INDEX posts_week_device ON posts (week_id, device_id);
CREATE INDEX posts_week_status ON posts (week_id, status, votes DESC);

CREATE TABLE votes (
  post_id    INTEGER NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  voter_id   TEXT NOT NULL,
  ip_hash    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, voter_id)
);
CREATE INDEX votes_post_ip ON votes (post_id, ip_hash);

CREATE TABLE reports (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id    INTEGER NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  reason     TEXT NOT NULL,
  details    TEXT NOT NULL DEFAULT '',
  ip_hash    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  resolved   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX reports_open ON reports (resolved, created_at);
