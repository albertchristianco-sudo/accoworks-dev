-- A pending proposal must survive unrelated sheet saves without changing
-- the approved sheet or its version. 0004 restricts level_picks to ASIs.
-- One revisioned proposal at a time, separate from the independent ASI.
ALTER TABLE characters ADD COLUMN progress_pick TEXT NOT NULL DEFAULT '{}';
