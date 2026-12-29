-- QuickTix additions for Supabase. Apply schema/postgres.sql first, then this.
-- Safe to run more than once.
--
-- QuickTix runs on your server with the secret (service_role) key and enforces
-- access itself. Browsers must never reach these tables, so row level security
-- is on without any policy, and the public roles have no privileges.

ALTER TABLE public.quicktix_log_events         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quicktix_tickets            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quicktix_ticket_trail_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quicktix_ticket_comments    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quicktix_ticket_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quicktix_ticket_history     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quicktix_identity_links     ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON
  public.quicktix_log_events,
  public.quicktix_tickets,
  public.quicktix_ticket_trail_events,
  public.quicktix_ticket_comments,
  public.quicktix_ticket_attachments,
  public.quicktix_ticket_history,
  public.quicktix_identity_links
FROM anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.quicktix_log_events,
  public.quicktix_tickets,
  public.quicktix_ticket_trail_events,
  public.quicktix_ticket_comments,
  public.quicktix_ticket_attachments,
  public.quicktix_ticket_history,
  public.quicktix_identity_links
TO service_role;

-- The REST API sends one statement per request. Writes that must happen
-- completely or not at all therefore need functions.
--
-- Checks the expected values, then changes the ticket and adds its history.
CREATE OR REPLACE FUNCTION public.quicktix_update_ticket(
  target_ticket_id text,
  expected_values jsonb,
  new_values jsonb,
  history_entries jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  ticket public.quicktix_tickets;
BEGIN
  SELECT * INTO ticket FROM public.quicktix_tickets
  WHERE ticket_id = target_ticket_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'missing';
  END IF;
  IF jsonb_populate_record(ticket, expected_values) IS DISTINCT FROM ticket THEN
    RETURN 'stale';
  END IF;
  ticket := jsonb_populate_record(ticket, new_values);
  UPDATE public.quicktix_tickets SET
    title = ticket.title,
    description = ticket.description,
    status = ticket.status,
    priority = ticket.priority,
    severity = ticket.severity,
    origin = ticket.origin,
    reporter_user_id = ticket.reporter_user_id,
    reporter_anonymous_id = ticket.reporter_anonymous_id,
    assignee_id = ticket.assignee_id,
    category = ticket.category,
    tags = ticket.tags,
    fingerprint = ticket.fingerprint,
    open_fingerprint = ticket.open_fingerprint,
    occurrence_count = ticket.occurrence_count,
    affected_user_ids = ticket.affected_user_ids,
    environment = ticket.environment,
    external_issue_url = ticket.external_issue_url,
    updated_at = ticket.updated_at,
    last_occurred_at = ticket.last_occurred_at
  WHERE ticket_id = target_ticket_id;
  INSERT INTO public.quicktix_ticket_history
  SELECT * FROM jsonb_populate_recordset(
    NULL::public.quicktix_ticket_history, history_entries
  );
  RETURN 'written';
END;
$$;

CREATE OR REPLACE FUNCTION public.quicktix_insert_ticket_comment(
  new_record jsonb,
  history_entry jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM public.quicktix_tickets
  WHERE ticket_id = new_record ->> 'ticket_id' FOR KEY SHARE;
  IF NOT FOUND THEN
    RETURN 'missing';
  END IF;
  INSERT INTO public.quicktix_ticket_comments
  SELECT * FROM jsonb_populate_record(
    NULL::public.quicktix_ticket_comments, new_record
  )
  ON CONFLICT (comment_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN 'duplicate';
  END IF;
  INSERT INTO public.quicktix_ticket_history
  SELECT * FROM jsonb_populate_record(
    NULL::public.quicktix_ticket_history, history_entry
  );
  RETURN 'written';
END;
$$;

CREATE OR REPLACE FUNCTION public.quicktix_insert_ticket_attachment(
  new_record jsonb,
  history_entry jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM public.quicktix_tickets
  WHERE ticket_id = new_record ->> 'ticket_id' FOR KEY SHARE;
  IF NOT FOUND THEN
    RETURN 'missing';
  END IF;
  INSERT INTO public.quicktix_ticket_attachments
  SELECT * FROM jsonb_populate_record(
    NULL::public.quicktix_ticket_attachments, new_record
  )
  ON CONFLICT (attachment_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN 'duplicate';
  END IF;
  INSERT INTO public.quicktix_ticket_history
  SELECT * FROM jsonb_populate_record(
    NULL::public.quicktix_ticket_history, history_entry
  );
  RETURN 'written';
END;
$$;

CREATE OR REPLACE FUNCTION public.quicktix_record_ticket_occurrence(
  target_open_fingerprint text,
  target_affected_user_id text,
  target_occurred_at timestamptz
)
RETURNS SETOF public.quicktix_tickets
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  UPDATE public.quicktix_tickets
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
  public.quicktix_update_ticket(text, jsonb, jsonb, jsonb),
  public.quicktix_insert_ticket_comment(jsonb, jsonb),
  public.quicktix_insert_ticket_attachment(jsonb, jsonb),
  public.quicktix_record_ticket_occurrence(text, text, timestamptz)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.quicktix_update_ticket(text, jsonb, jsonb, jsonb),
  public.quicktix_insert_ticket_comment(jsonb, jsonb),
  public.quicktix_insert_ticket_attachment(jsonb, jsonb),
  public.quicktix_record_ticket_occurrence(text, text, timestamptz)
TO service_role;
