-- Finished pieces of a transcript, so the page can show them while the rest is still running.
-- Removed as soon as the full result is stored, and with the job otherwise.
CREATE TABLE job_parts (
  job_id   TEXT NOT NULL,
  part     INTEGER NOT NULL,
  segments TEXT NOT NULL,
  PRIMARY KEY (job_id, part)
);
