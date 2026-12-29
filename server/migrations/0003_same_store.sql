-- A store visited on two routes has two numbers in Woojin's list (e.g. #28 on Rt.3 and #124 on Rt.11).
-- same_as links the second number to the first, so a consignment store's last delivery is found on either route.
ALTER TABLE stores ADD COLUMN same_as INTEGER;
