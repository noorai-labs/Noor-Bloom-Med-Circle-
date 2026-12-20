ALTER TABLE verification_applications ADD COLUMN experience_years INTEGER
  CHECK (typeof(experience_years) = 'integer' AND experience_years BETWEEN 0 AND 80 OR experience_years IS NULL);
ALTER TABLE verification_applications ADD COLUMN patients_seen INTEGER
  CHECK (typeof(patients_seen) = 'integer' AND patients_seen BETWEEN 0 AND 10000000 OR patients_seen IS NULL);
ALTER TABLE verification_applications ADD COLUMN reported_rating REAL
  CHECK (reported_rating BETWEEN 0 AND 5 OR reported_rating IS NULL);
