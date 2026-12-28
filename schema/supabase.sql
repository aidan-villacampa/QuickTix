-- TixFix additions for Supabase. Apply schema/postgres.sql first, then this.
-- Safe to run more than once.
--
-- TixFix runs on your server with the secret (service_role) key and enforces
-- access itself. Browsers must never reach these tables, so row level security
-- is on without any policy, and the public roles have no privileges.

ALTER TABLE public.tixfix_log_events         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tixfix_tickets            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tixfix_ticket_trail_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tixfix_ticket_comments    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tixfix_ticket_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tixfix_ticket_history     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tixfix_identity_links     ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON
  public.tixfix_log_events,
  public.tixfix_tickets,
  public.tixfix_ticket_trail_events,
  public.tixfix_ticket_comments,
  public.tixfix_ticket_attachments,
  public.tixfix_ticket_history,
  public.tixfix_identity_links
FROM anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.tixfix_log_events,
  public.tixfix_tickets,
  public.tixfix_ticket_trail_events,
  public.tixfix_ticket_comments,
  public.tixfix_ticket_attachments,
  public.tixfix_ticket_history,
  public.tixfix_identity_links
TO service_role;

-- The REST API cannot increment a column, so counting a repeated error
-- atomically needs a function.
CREATE OR REPLACE FUNCTION public.tixfix_record_ticket_occurrence(
  target_open_fingerprint text,
  target_affected_user_id text,
  target_occurred_at timestamptz
)
RETURNS SETOF public.tixfix_tickets
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  UPDATE public.tixfix_tickets
  SET
    occurrence_count = occurrence_count + 1,
    last_occurred_at = target_occurred_at,
    updated_at = target_occurred_at,
    affected_user_ids = CASE
      WHEN target_affected_user_id IS NULL
        OR affected_user_ids @> jsonb_build_array(target_affected_user_id)
      THEN affected_user_ids
      ELSE affected_user_ids || jsonb_build_array(target_affected_user_id)
    END
  WHERE open_fingerprint = target_open_fingerprint
  RETURNING *;
$$;

REVOKE ALL ON FUNCTION
  public.tixfix_record_ticket_occurrence(text, text, timestamptz)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.tixfix_record_ticket_occurrence(text, text, timestamptz)
TO service_role;
