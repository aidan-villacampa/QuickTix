-- QuickTix schema for PostgreSQL 13 and later. Safe to run more than once.

CREATE TABLE IF NOT EXISTS quicktix_log_events (
  event_id      text        PRIMARY KEY,
  user_id       text,
  anonymous_id  text,
  session_id    text,
  kind          text        NOT NULL,
  name          text        NOT NULL,
  data          jsonb       NOT NULL,
  occurred_at   timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS quicktix_log_events_user_index
  ON quicktix_log_events (user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS quicktix_log_events_anonymous_index
  ON quicktix_log_events (anonymous_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS quicktix_log_events_occurred_index
  ON quicktix_log_events (occurred_at);

CREATE TABLE IF NOT EXISTS quicktix_tickets (
  ticket_id              text        PRIMARY KEY,
  title                  text        NOT NULL,
  description            text        NOT NULL,
  status                 text        NOT NULL,
  priority               text        NOT NULL,
  severity               text        NOT NULL,
  origin                 text        NOT NULL,
  reporter_user_id       text,
  reporter_anonymous_id  text,
  assignee_id            text,
  category               text,
  tags                   jsonb       NOT NULL,
  fingerprint            text,
  -- Set only while the ticket is active. Uniqueness is what stops two
  -- identical errors arriving together from opening two tickets.
  open_fingerprint       text        UNIQUE,
  occurrence_count       integer     NOT NULL,
  affected_user_ids      jsonb       NOT NULL,
  environment            jsonb       NOT NULL,
  external_issue_url     text,
  created_at             timestamptz NOT NULL,
  updated_at             timestamptz NOT NULL,
  last_occurred_at       timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS quicktix_tickets_created_index
  ON quicktix_tickets (created_at DESC, ticket_id DESC);
CREATE INDEX IF NOT EXISTS quicktix_tickets_reporter_user_index
  ON quicktix_tickets (reporter_user_id);
CREATE INDEX IF NOT EXISTS quicktix_tickets_reporter_anonymous_index
  ON quicktix_tickets (reporter_anonymous_id);
CREATE INDEX IF NOT EXISTS quicktix_tickets_assignee_index
  ON quicktix_tickets (assignee_id);
CREATE INDEX IF NOT EXISTS quicktix_tickets_tags_index
  ON quicktix_tickets USING gin (tags);
CREATE INDEX IF NOT EXISTS quicktix_tickets_affected_users_index
  ON quicktix_tickets USING gin (affected_user_ids);

CREATE TABLE IF NOT EXISTS quicktix_ticket_trail_events (
  ticket_id     text        NOT NULL
    REFERENCES quicktix_tickets (ticket_id) ON DELETE CASCADE,
  event_id      text        NOT NULL,
  user_id       text,
  anonymous_id  text,
  session_id    text,
  kind          text        NOT NULL,
  name          text        NOT NULL,
  data          jsonb       NOT NULL,
  occurred_at   timestamptz NOT NULL,
  PRIMARY KEY (ticket_id, event_id)
);

CREATE TABLE IF NOT EXISTS quicktix_ticket_comments (
  comment_id   text        PRIMARY KEY,
  ticket_id    text        NOT NULL
    REFERENCES quicktix_tickets (ticket_id) ON DELETE CASCADE,
  author_id    text,
  author_role  text        NOT NULL,
  body         text        NOT NULL,
  visibility   text        NOT NULL,
  created_at   timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS quicktix_ticket_comments_ticket_index
  ON quicktix_ticket_comments (ticket_id, created_at);

CREATE TABLE IF NOT EXISTS quicktix_ticket_attachments (
  attachment_id   text        PRIMARY KEY,
  ticket_id       text        NOT NULL
    REFERENCES quicktix_tickets (ticket_id) ON DELETE CASCADE,
  file_name       text        NOT NULL,
  content_type    text        NOT NULL,
  size_bytes      bigint      NOT NULL,
  url             text        NOT NULL,
  uploaded_by_id  text,
  created_at      timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS quicktix_ticket_attachments_ticket_index
  ON quicktix_ticket_attachments (ticket_id, created_at);

CREATE TABLE IF NOT EXISTS quicktix_ticket_history (
  history_id      text        PRIMARY KEY,
  ticket_id       text        NOT NULL
    REFERENCES quicktix_tickets (ticket_id) ON DELETE CASCADE,
  actor_id        text,
  actor_role      text        NOT NULL,
  field           text        NOT NULL,
  previous_value  jsonb,
  next_value      jsonb,
  created_at      timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS quicktix_ticket_history_ticket_index
  ON quicktix_ticket_history (ticket_id, created_at);

CREATE TABLE IF NOT EXISTS quicktix_identity_links (
  anonymous_id  text        PRIMARY KEY,
  user_id       text        NOT NULL,
  linked_at     timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS quicktix_identity_links_user_index
  ON quicktix_identity_links (user_id);
