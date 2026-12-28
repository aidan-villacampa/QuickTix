-- QuickTix schema for MySQL 8. Safe to run more than once.
--
-- The binary collation is required. MySQL's default collations ignore case,
-- which would treat the user IDs "Alice" and "alice" as the same person.
--
-- Timestamps are ISO 8601 UTC text, such as 2026-01-31T09:30:00.000Z. They
-- sort chronologically and are unaffected by server or driver time zones.

CREATE TABLE IF NOT EXISTS quicktix_log_events (
  event_id      VARCHAR(191) NOT NULL PRIMARY KEY,
  user_id       VARCHAR(191),
  anonymous_id  VARCHAR(191),
  session_id    VARCHAR(191),
  kind          VARCHAR(32)  NOT NULL,
  name          TEXT         NOT NULL,
  data          JSON         NOT NULL,
  occurred_at   CHAR(24)     NOT NULL,
  INDEX quicktix_log_events_user_index (user_id, occurred_at),
  INDEX quicktix_log_events_anonymous_index (anonymous_id, occurred_at),
  INDEX quicktix_log_events_occurred_index (occurred_at)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_bin;

-- open_fingerprint is set only while the ticket is active. Its uniqueness is
-- what stops two identical errors arriving together from opening two tickets.
CREATE TABLE IF NOT EXISTS quicktix_tickets (
  ticket_id              VARCHAR(191) NOT NULL PRIMARY KEY,
  title                  TEXT         NOT NULL,
  description            MEDIUMTEXT   NOT NULL,
  status                 VARCHAR(32)  NOT NULL,
  priority               VARCHAR(32)  NOT NULL,
  severity               VARCHAR(32)  NOT NULL,
  origin                 VARCHAR(32)  NOT NULL,
  reporter_user_id       VARCHAR(191),
  reporter_anonymous_id  VARCHAR(191),
  assignee_id            VARCHAR(191),
  category               TEXT,
  tags                   JSON         NOT NULL,
  fingerprint            VARCHAR(64),
  open_fingerprint       VARCHAR(64),
  occurrence_count       INT          NOT NULL,
  affected_user_ids      JSON         NOT NULL,
  environment            JSON         NOT NULL,
  external_issue_url     TEXT,
  created_at             CHAR(24)     NOT NULL,
  updated_at             CHAR(24)     NOT NULL,
  last_occurred_at       CHAR(24)     NOT NULL,
  UNIQUE INDEX quicktix_tickets_open_fingerprint_index (open_fingerprint),
  INDEX quicktix_tickets_created_index (created_at, ticket_id),
  INDEX quicktix_tickets_reporter_user_index (reporter_user_id),
  INDEX quicktix_tickets_reporter_anonymous_index (reporter_anonymous_id),
  INDEX quicktix_tickets_assignee_index (assignee_id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_bin;

CREATE TABLE IF NOT EXISTS quicktix_ticket_trail_events (
  ticket_id     VARCHAR(191) NOT NULL,
  event_id      VARCHAR(191) NOT NULL,
  user_id       VARCHAR(191),
  anonymous_id  VARCHAR(191),
  session_id    VARCHAR(191),
  kind          VARCHAR(32)  NOT NULL,
  name          TEXT         NOT NULL,
  data          JSON         NOT NULL,
  occurred_at   CHAR(24)     NOT NULL,
  PRIMARY KEY (ticket_id, event_id),
  FOREIGN KEY (ticket_id) REFERENCES quicktix_tickets (ticket_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_bin;

CREATE TABLE IF NOT EXISTS quicktix_ticket_comments (
  comment_id   VARCHAR(191) NOT NULL PRIMARY KEY,
  ticket_id    VARCHAR(191) NOT NULL,
  author_id    VARCHAR(191),
  author_role  VARCHAR(32)  NOT NULL,
  body         MEDIUMTEXT   NOT NULL,
  visibility   VARCHAR(32)  NOT NULL,
  created_at   CHAR(24)     NOT NULL,
  INDEX quicktix_ticket_comments_ticket_index (ticket_id, created_at),
  FOREIGN KEY (ticket_id) REFERENCES quicktix_tickets (ticket_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_bin;

CREATE TABLE IF NOT EXISTS quicktix_ticket_attachments (
  attachment_id   VARCHAR(191) NOT NULL PRIMARY KEY,
  ticket_id       VARCHAR(191) NOT NULL,
  file_name       TEXT         NOT NULL,
  content_type    TEXT         NOT NULL,
  size_bytes      BIGINT       NOT NULL,
  url             TEXT         NOT NULL,
  uploaded_by_id  VARCHAR(191),
  created_at      CHAR(24)     NOT NULL,
  INDEX quicktix_ticket_attachments_ticket_index (ticket_id, created_at),
  FOREIGN KEY (ticket_id) REFERENCES quicktix_tickets (ticket_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_bin;

CREATE TABLE IF NOT EXISTS quicktix_ticket_history (
  history_id      VARCHAR(191) NOT NULL PRIMARY KEY,
  ticket_id       VARCHAR(191) NOT NULL,
  actor_id        VARCHAR(191),
  actor_role      VARCHAR(32)  NOT NULL,
  field           VARCHAR(64)  NOT NULL,
  previous_value  JSON,
  next_value      JSON,
  created_at      CHAR(24)     NOT NULL,
  INDEX quicktix_ticket_history_ticket_index (ticket_id, created_at),
  FOREIGN KEY (ticket_id) REFERENCES quicktix_tickets (ticket_id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_bin;

CREATE TABLE IF NOT EXISTS quicktix_identity_links (
  anonymous_id  VARCHAR(191) NOT NULL PRIMARY KEY,
  user_id       VARCHAR(191) NOT NULL,
  linked_at     CHAR(24)     NOT NULL,
  INDEX quicktix_identity_links_user_index (user_id)
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_bin;
