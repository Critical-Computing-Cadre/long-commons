CREATE TABLE "amendments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lab" text NOT NULL,
	"run_id" bigint NOT NULL,
	"world_id" text,
	"body" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "beliefs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lab" text NOT NULL,
	"run_id" bigint NOT NULL,
	"world_id" text,
	"body" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "checks" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lab" text NOT NULL,
	"run_id" bigint NOT NULL,
	"world_id" text,
	"body" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "codes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lab" text NOT NULL,
	"run_id" bigint NOT NULL,
	"world_id" text,
	"body" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "decisions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lab" text NOT NULL,
	"run_id" bigint NOT NULL,
	"world_id" text,
	"body" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lab" text NOT NULL,
	"run_id" bigint NOT NULL,
	"world_id" text NOT NULL,
	"event_id" text NOT NULL,
	"body" jsonb NOT NULL,
	CONSTRAINT "events_run_world_event" UNIQUE("run_id","world_id","event_id")
);
--> statement-breakpoint
CREATE TABLE "gate_rows" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lab" text NOT NULL,
	"run_id" bigint NOT NULL,
	"world_id" text,
	"body" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mandates" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lab" text NOT NULL,
	"run_id" bigint NOT NULL,
	"world_id" text,
	"body" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "members" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lab" text NOT NULL,
	"run_id" bigint NOT NULL,
	"world_id" text,
	"body" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "model_calls" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lab" text NOT NULL,
	"run_id" bigint NOT NULL,
	"world_id" text,
	"body" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "run_files" (
	"lab" text NOT NULL,
	"run_id" bigint NOT NULL,
	"path" text NOT NULL,
	"text" text NOT NULL,
	CONSTRAINT "run_files_run_id_path_pk" PRIMARY KEY("run_id","path")
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lab" text NOT NULL,
	"name" text NOT NULL,
	"plan" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "runs_lab_name" UNIQUE("lab","name")
);
--> statement-breakpoint
CREATE TABLE "violations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lab" text NOT NULL,
	"run_id" bigint NOT NULL,
	"world_id" text,
	"body" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "votes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lab" text NOT NULL,
	"run_id" bigint NOT NULL,
	"world_id" text,
	"body" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "worlds" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lab" text NOT NULL,
	"run_id" bigint NOT NULL,
	"world_id" text,
	"body" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "amendments" ADD CONSTRAINT "amendments_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "beliefs" ADD CONSTRAINT "beliefs_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "checks_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "codes" ADD CONSTRAINT "codes_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "decisions" ADD CONSTRAINT "decisions_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gate_rows" ADD CONSTRAINT "gate_rows_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mandates" ADD CONSTRAINT "mandates_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_calls" ADD CONSTRAINT "model_calls_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_files" ADD CONSTRAINT "run_files_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "violations" ADD CONSTRAINT "violations_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "votes" ADD CONSTRAINT "votes_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worlds" ADD CONSTRAINT "worlds_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "amendments_run" ON "amendments" USING btree ("run_id","id");--> statement-breakpoint
CREATE INDEX "beliefs_run" ON "beliefs" USING btree ("run_id","id");--> statement-breakpoint
CREATE INDEX "checks_run" ON "checks" USING btree ("run_id","id");--> statement-breakpoint
CREATE INDEX "codes_run" ON "codes" USING btree ("run_id","id");--> statement-breakpoint
CREATE INDEX "decisions_run" ON "decisions" USING btree ("run_id","id");--> statement-breakpoint
CREATE INDEX "events_run" ON "events" USING btree ("run_id","id");--> statement-breakpoint
CREATE INDEX "gate_rows_run" ON "gate_rows" USING btree ("run_id","id");--> statement-breakpoint
CREATE INDEX "mandates_run" ON "mandates" USING btree ("run_id","id");--> statement-breakpoint
CREATE INDEX "members_run" ON "members" USING btree ("run_id","id");--> statement-breakpoint
CREATE INDEX "model_calls_run" ON "model_calls" USING btree ("run_id","id");--> statement-breakpoint
CREATE INDEX "violations_run" ON "violations" USING btree ("run_id","id");--> statement-breakpoint
CREATE INDEX "votes_run" ON "votes" USING btree ("run_id","id");--> statement-breakpoint
CREATE INDEX "worlds_run" ON "worlds" USING btree ("run_id","id");