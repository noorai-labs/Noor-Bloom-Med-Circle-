CREATE TABLE provider_favorites (
  user_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  PRIMARY KEY (user_id, provider_id)
);
