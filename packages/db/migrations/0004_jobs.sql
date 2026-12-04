-- Uploads and jobs, each lab's kept apart as its runs are (ADR 29 and 30).
ALTER TABLE "uploads" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "uploads_lab" ON "uploads"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "upload_files" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "upload_files_lab" ON "upload_files"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "jobs_lab" ON "jobs"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "job_files" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "job_files_lab" ON "job_files"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
-- A worker takes the oldest job no live worker holds: one waiting, or one left running by a worker
-- whose connection ended. The job's advisory lock is taken by the calling session and held until it
-- unlocks it or ends, so a job is never worked twice at once. A job tried but not taken keeps no
-- lock. It runs as the owner, so it sees every lab, and returns only the job's id, lab and attempts.
-- A run name is held by the job making it, from when it's asked for until it fails: two jobs never
-- make one run, even when two people press Simulate at once.
CREATE UNIQUE INDEX jobs_run_held ON jobs (lab, run) WHERE run IS NOT NULL AND state <> 'failed';
--> statement-breakpoint
CREATE FUNCTION take_job()
  RETURNS TABLE (id uuid, lab text, attempts integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  candidate uuid;
  lock_key bigint;
BEGIN
  FOR candidate IN
    SELECT j.id FROM jobs j WHERE j.state IN ('waiting', 'running') ORDER BY j.asked_at, j.id
  LOOP
    lock_key := hashtextextended('job:' || candidate::text, 0);
    IF pg_try_advisory_lock(lock_key) THEN
      -- A job left running three times stopped its worker each time: it ends, so the jobs behind
      -- it aren't held up for ever (ADR 30).
      UPDATE jobs j SET state = 'failed', finished_at = now(),
          reason = 'This job stopped its worker 3 times, so it isn''t tried again. It may be too big to run here.'
        WHERE j.id = candidate AND j.state = 'running' AND j.attempts >= 3;
      IF FOUND THEN
        PERFORM pg_advisory_unlock(lock_key);
        CONTINUE;
      END IF;
      -- Read again under the lock: the job may have ended since the list was read.
      RETURN QUERY
        UPDATE jobs j SET state = 'running', started_at = now(), attempts = j.attempts + 1
        WHERE j.id = candidate AND j.state IN ('waiting', 'running')
        RETURNING j.id, j.lab, j.attempts;
      IF FOUND THEN
        RETURN;
      END IF;
      PERFORM pg_advisory_unlock(lock_key);
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION take_job() FROM PUBLIC;
--> statement-breakpoint
-- The operator's counts of uploads and jobs: numbers for each lab, never a file's text. Failures are
-- the last day's, so a lab in trouble now stands out.
CREATE FUNCTION lab_activity()
  RETURNS TABLE (lab text, uploads bigint, jobs_waiting bigint, jobs_running bigint, jobs_failed_today bigint)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT l.lab,
    (SELECT count(*) FROM uploads u WHERE u.lab = l.lab)::bigint,
    (SELECT count(*) FROM jobs j WHERE j.lab = l.lab AND j.state = 'waiting')::bigint,
    (SELECT count(*) FROM jobs j WHERE j.lab = l.lab AND j.state = 'running')::bigint,
    (SELECT count(*) FROM jobs j WHERE j.lab = l.lab AND j.state = 'failed'
      AND j.finished_at > now() - interval '1 day')::bigint
  FROM (SELECT u.lab FROM uploads u UNION SELECT j.lab FROM jobs j) l
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION lab_activity() FROM PUBLIC;
