-- stop-the-api: a Long Commons from part 1 never sets app.lab, so once this is on it can't see or save its runs.
-- Each lab's rows kept apart by Postgres (ADR 29). The app's login sees and writes only the rows of
-- the lab its transaction names with set_config('app.lab', <lab>, true), and none when it names
-- none. The owner isn't held by these policies, as Postgres owners never are.
ALTER TABLE "runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "runs_lab" ON "runs"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "worlds" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "worlds_lab" ON "worlds"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "members" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "members_lab" ON "members"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "gate_rows" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "gate_rows_lab" ON "gate_rows"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "model_calls" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "model_calls_lab" ON "model_calls"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "mandates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "mandates_lab" ON "mandates"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "votes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "votes_lab" ON "votes"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "violations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "violations_lab" ON "violations"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "amendments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "amendments_lab" ON "amendments"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "checks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "checks_lab" ON "checks"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "decisions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "decisions_lab" ON "decisions"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "codes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "codes_lab" ON "codes"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "beliefs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "beliefs_lab" ON "beliefs"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "events_lab" ON "events"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
ALTER TABLE "run_files" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "run_files_lab" ON "run_files"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
-- The operator's counts: numbers for each lab, never a row's body or a file's text. It runs as the
-- owner, so it sees every lab.
CREATE FUNCTION lab_counts()
  RETURNS TABLE (lab text, runs bigint, worlds bigint, model_calls bigint, last_saved timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT r.lab,
    count(*)::bigint,
    (SELECT count(*) FROM worlds w WHERE w.lab = r.lab)::bigint,
    (SELECT count(*) FROM model_calls m WHERE m.lab = r.lab)::bigint,
    max(r.saved_at)
  FROM runs r
  GROUP BY r.lab
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION lab_counts() FROM PUBLIC;
