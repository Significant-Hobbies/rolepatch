-- NULL means delivered, zero means retryable, a future timestamp reserves delivery.
ALTER TABLE pack_reviews ADD COLUMN alert_retry_at INTEGER DEFAULT 0;
