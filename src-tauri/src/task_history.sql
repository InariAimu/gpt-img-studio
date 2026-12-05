-- The studio document stays authoritative for sync, archives and older clients.
-- Keep its queryable history in the same transaction as every document write.
CREATE TABLE generation_task_history (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    created_at TEXT AS (json_extract(data, '$.createdAt')),
    session_id TEXT AS (json_extract(data, '$.sessionId')),
    status TEXT AS (json_extract(data, '$.status'))
);
CREATE INDEX generation_task_order ON generation_task_history(created_at DESC, id);
CREATE INDEX generation_task_session ON generation_task_history(session_id);
CREATE INDEX generation_task_status ON generation_task_history(status);
CREATE INDEX gallery_task_order ON gallery_import_tasks(created_at DESC, id);
CREATE INDEX gallery_task_status ON gallery_import_tasks(json_extract(data, '$.status'));

INSERT INTO generation_task_history(id, data)
SELECT json_extract(value, '$.id'), value FROM studio_state, json_each(document, '$.jobs');

CREATE TRIGGER generation_history_update AFTER UPDATE OF document ON studio_state
WHEN json_extract(OLD.document, '$.jobs') IS NOT json_extract(NEW.document, '$.jobs')
BEGIN
    DELETE FROM generation_task_history
    WHERE id NOT IN (SELECT json_extract(value, '$.id') FROM json_each(NEW.document, '$.jobs'));
    INSERT INTO generation_task_history(id, data)
    SELECT json_extract(value, '$.id'), value FROM json_each(NEW.document, '$.jobs') WHERE true
    ON CONFLICT(id) DO UPDATE SET data = excluded.data WHERE data != excluded.data;
END;
