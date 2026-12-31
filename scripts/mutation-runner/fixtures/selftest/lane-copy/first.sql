-- Loaded into the lane copy. It creates what a copy of one database would lose: a role and a cron job.
CREATE EXTENSION pg_cron;
SELECT cron.schedule('lane-copy-shared', '35 * * * *', 'SELECT 1');
CREATE ROLE lane_copy_shared NOLOGIN;
CREATE TABLE lane_copy_a (id BIGINT PRIMARY KEY);
