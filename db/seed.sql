-- Demo data. Every person here is invented.

INSERT INTO ngos(id, name) VALUES
  ('saylani',   'Saylani Welfare (demo)'),
  ('other-ngo', 'Second NGO (demo)');

INSERT INTO locations(ngo_id, name, area, base_meals) VALUES
  ('saylani', 'Korangi Dastarkhwan',     'Korangi',     1800),
  ('saylani', 'Orangi Dastarkhwan',      'Orangi',      1400),
  ('saylani', 'Lyari Dastarkhwan',       'Lyari',       1100),
  ('saylani', 'Bahadurabad Dastarkhwan', 'Bahadurabad',  900),
  ('other-ngo', 'Second NGO Kitchen',     'Landhi',       600);

-- 60 days of meals with a Friday bump, so the forecast has a pattern to find.
INSERT INTO meal_logs(location_id, day, cooked, served, leftover)
SELECT l.id, d::date, s.served + s.extra, s.served, s.extra
FROM locations l
CROSS JOIN generate_series(CURRENT_DATE - 60, CURRENT_DATE - 1, interval '1 day') AS d
CROSS JOIN LATERAL (
  SELECT (l.base_meals
          * (CASE WHEN extract(dow FROM d) = 5 THEN 1.25 ELSE 1 END)
          * (0.95 + random() * 0.10))::int        AS served,
         (20 + random() * 80 + l.id * 0 + extract(day FROM d) * 0)::int AS extra
) s;

-- An existing Saylani family. Submit "Mohd Aslam", phone 0321-1234567 to see a fuzzy match.
INSERT INTO households(ngo_id, head_name, name_roman, father_name, phone, phone_token, cnic_token, cnic_last4, address, area, family_size)
VALUES ('saylani', 'محمد اسلم', 'Muhammad Aslam', 'Ghulam Rasool', '03211234567',
        encode(hmac('03211234567',   'dev-registry-key', 'sha256'), 'hex'),
        encode(hmac('4220198765431', 'dev-registry-key', 'sha256'), 'hex'),
        '5431', 'House 12, Street 4, Sector 33', 'Korangi', 6);

-- A family known only to the second NGO. Saylani sees a token match, never the record.
-- Acting as Saylani, submit CNIC 42101-1234567-1 or phone 0300-1234567 to see the cross-NGO flag.
-- It works both ways: acting as the Second NGO, submit CNIC 42201-9876543-1 (the Saylani family above).
INSERT INTO households(ngo_id, head_name, name_roman, phone_token, cnic_token, cnic_last4, area, family_size)
VALUES ('other-ngo', '(held by other NGO)', '(held by other NGO)',
        encode(hmac('03001234567',   'dev-registry-key', 'sha256'), 'hex'),
        encode(hmac('4210112345671', 'dev-registry-key', 'sha256'), 'hex'),
        '5671', 'Korangi', 5);
