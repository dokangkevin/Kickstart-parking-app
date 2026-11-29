-- Fictional demonstration seed. Generate rolling dates at load time so demos do not expire.
insert into public.demo_local_events(name,starts_at,ends_at,latitude,longitude) values
('Demo arena event',now()+interval '2 days',now()+interval '2 days 4 hours',49.2778,-123.1089),
('Demo waterfront conference',now()+interval '5 days',now()+interval '5 days 8 hours',49.2892,-123.1161);
