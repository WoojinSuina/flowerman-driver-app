-- Which days each route is delivered. days = weekday numbers "1,4" (0 = Sunday). Empty = not set yet (every day).
ALTER TABLE routes ADD COLUMN days TEXT NOT NULL DEFAULT '';
-- One-off extra delivery dates (holiday week, a missed day made up).
CREATE TABLE IF NOT EXISTS route_dates (route_id TEXT NOT NULL, date TEXT NOT NULL, PRIMARY KEY (route_id, date));
