INSERT INTO leads (id,name,email,headline,company,location,source,phone_e164) VALUES
('77000000-0000-4000-8000-000000000001','Sofia Alvarez','sofia.alvarez@example.com','Product Design Lead','Clover Studio','Madrid, ES','Employee referral',NULL),
('77000000-0000-4000-8000-000000000002','Theo Morgan','theo.morgan@example.com','Infrastructure Engineer','Pine Systems','London, UK','Meetup','+12025550180')
ON CONFLICT (id) DO NOTHING;

WITH source_lead AS (
    SELECT id FROM leads WHERE id='77000000-0000-4000-8000-000000000001' AND converted_talent_id IS NULL FOR UPDATE
)
INSERT INTO lead_notes (id,lead_id,author,body)
SELECT '77000000-0000-4000-8000-000000000011'::uuid,id,'Jordan Lee','Referred after a design systems meetup. Interested in accessibility-focused teams.'
FROM source_lead
ON CONFLICT (id) DO NOTHING;
