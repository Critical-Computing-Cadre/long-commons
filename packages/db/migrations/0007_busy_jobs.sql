-- What is going on every lab, for putting the hosted Long Commons to sleep or deploying: each job
-- that is waiting, running or stopped, with its lab, kind and run name. Never a file's text or a log.
CREATE FUNCTION busy_jobs()
  RETURNS TABLE (lab text, id uuid, kind text, state text, run text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT j.lab, j.id, j.kind, j.state, j.run
  FROM jobs j
  WHERE j.state IN ('waiting', 'running', 'stopped')
  ORDER BY j.lab, j.asked_at, j.id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION busy_jobs() FROM PUBLIC;
