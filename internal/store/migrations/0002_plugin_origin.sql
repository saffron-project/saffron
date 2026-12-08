ALTER TABLE plugins ADD COLUMN origin TEXT NOT NULL DEFAULT 'folder' CHECK(origin IN ('builtin','folder','official','community','url'));
ALTER TABLE plugins ADD COLUMN origin_ref TEXT NOT NULL DEFAULT '';
UPDATE plugins SET origin='builtin' WHERE source='builtin';
