CREATE TABLE "host_spending" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lab" text NOT NULL,
	"run" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"model" text NOT NULL,
	"cost_usd" numeric(12, 6) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lab_secrets" (
	"lab" text NOT NULL,
	"kind" text NOT NULL,
	"sealed" text NOT NULL,
	"last4" text NOT NULL,
	"url" text,
	"set_by" text NOT NULL,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lab_secrets_lab_kind_pk" PRIMARY KEY("lab","kind")
);
--> statement-breakpoint
ALTER TABLE "jobs" DROP CONSTRAINT "jobs_kind";--> statement-breakpoint
ALTER TABLE "jobs" DROP CONSTRAINT "jobs_state";--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "ask" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "asked_by" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "asked_why" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "question" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "next_flags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "takes" timestamp with time zone[] DEFAULT '{}'::timestamptz[] NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "labs" ADD COLUMN "starter_budget_usd" numeric(10, 2);--> statement-breakpoint
CREATE INDEX "host_spending_lab" ON "host_spending" USING btree ("lab");--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_ask" CHECK ("jobs"."ask" in ('stop', 'end'));--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_kind" CHECK ("jobs"."kind" in ('simulate', 'sweep', 'launch'));--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_state" CHECK ("jobs"."state" in ('waiting', 'running', 'stopped', 'done', 'failed'));
--> statement-breakpoint
-- A lab's sealed keys and what the host has paid for its runs, each lab's kept apart (ADR 29).
ALTER TABLE "lab_secrets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "lab_secrets_lab" ON "lab_secrets"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "host_spending" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "host_spending_lab" ON "host_spending"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
-- take_job() is the sweep and simulation worker's, and now leaves launched runs to take_run().
-- Same signature, so the old code keeps working while this runs.
CREATE OR REPLACE FUNCTION take_job()
  RETURNS TABLE (id uuid, lab text, attempts integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  candidate uuid;
  lock_key bigint;
BEGIN
  FOR candidate IN
    SELECT j.id FROM jobs j
      WHERE j.state IN ('waiting', 'running') AND j.kind <> 'launch'
      ORDER BY j.asked_at, j.id
  LOOP
    lock_key := hashtextextended('job:' || candidate::text, 0);
    IF pg_try_advisory_lock(lock_key) THEN
      UPDATE jobs j SET state = 'failed', finished_at = now(),
          reason = 'This job stopped its worker 3 times, so it isn''t tried again. It may be too big to run here.'
        WHERE j.id = candidate AND j.state = 'running' AND j.attempts >= 3;
      IF FOUND THEN
        PERFORM pg_advisory_unlock(lock_key);
        CONTINUE;
      END IF;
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
-- The runs worker takes the oldest launched run no live worker holds, with the same advisory lock
-- take_job() uses. It holds the lock for the calling session and records each take in `takes`. A run
-- that stops its worker is taken again, never failed for it: a launched run may go on for days.
CREATE FUNCTION take_run()
  RETURNS TABLE (id uuid, lab text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  candidate uuid;
  lock_key bigint;
BEGIN
  FOR candidate IN
    SELECT j.id FROM jobs j
      WHERE j.state IN ('waiting', 'running') AND j.kind = 'launch'
      ORDER BY j.asked_at, j.id
  LOOP
    lock_key := hashtextextended('job:' || candidate::text, 0);
    IF pg_try_advisory_lock(lock_key) THEN
      -- Read again under the lock: the job may have stopped or ended since the list was read.
      RETURN QUERY
        UPDATE jobs j SET state = 'running', started_at = coalesce(j.started_at, now()),
          takes = j.takes || now()
        WHERE j.id = candidate AND j.state IN ('waiting', 'running')
        RETURNING j.id, j.lab;
      IF FOUND THEN
        RETURN;
      END IF;
      PERFORM pg_advisory_unlock(lock_key);
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION take_run() FROM PUBLIC;
--> statement-breakpoint
-- The operator's view of hosting: each lab's starter budget, what the host has paid, and how many
-- launched runs are going or stopped. Numbers only.
CREATE FUNCTION lab_hosting()
  RETURNS TABLE (lab text, starter_budget_usd numeric, host_used_usd numeric, runs_going bigint, runs_stopped bigint)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT l.slug, l.starter_budget_usd,
    (SELECT coalesce(sum(s.cost_usd), 0) FROM host_spending s WHERE s.lab = l.slug),
    (SELECT count(*) FROM jobs j WHERE j.lab = l.slug AND j.kind = 'launch'
      AND j.state IN ('waiting', 'running'))::bigint,
    (SELECT count(*) FROM jobs j WHERE j.lab = l.slug AND j.kind = 'launch'
      AND j.state = 'stopped')::bigint
  FROM labs l
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION lab_hosting() FROM PUBLIC;
