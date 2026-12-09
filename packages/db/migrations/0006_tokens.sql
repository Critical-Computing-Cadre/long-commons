CREATE TABLE "lab_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lab" text NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"hash" text NOT NULL,
	"made_by" text NOT NULL,
	"made_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_by" text,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "lab_tokens_hash_unique" UNIQUE("hash"),
	CONSTRAINT "lab_tokens_role" CHECK ("lab_tokens"."role" in ('viewer', 'editor', 'owner'))
);
--> statement-breakpoint
ALTER TABLE "labs" ADD COLUMN "job_cap" integer DEFAULT 10;--> statement-breakpoint
CREATE INDEX "lab_tokens_lab" ON "lab_tokens" USING btree ("lab");
--> statement-breakpoint
-- A lab's tokens, each lab's kept apart like its other rows (ADR 29).
ALTER TABLE "lab_tokens" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "lab_tokens_lab" ON "lab_tokens"
  USING (lab = current_setting('app.lab', true))
  WITH CHECK (lab = current_setting('app.lab', true));
--> statement-breakpoint
-- A request carries a token and no lab, so the lab is found from the token's hash. This gives back
-- one row, and only for a token that isn't revoked. It never gives the hash.
CREATE FUNCTION token_for(token_hash text)
  RETURNS TABLE (id uuid, lab text, name text, role text, made_by text, lab_name text, lab_status text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT t.id, t.lab, t.name, t.role, t.made_by, l.name, l.status
  FROM lab_tokens t JOIN labs l ON l.slug = t.lab
  WHERE t.hash = token_hash AND t.revoked_at IS NULL
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION token_for(text) FROM PUBLIC;
