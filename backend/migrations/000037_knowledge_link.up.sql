CREATE TABLE IF NOT EXISTS knowledge_link (
    id         text PRIMARY KEY,
    src_type   text NOT NULL,
    src_key    text NOT NULL,
    dst_type   text NOT NULL,
    dst_key    text NOT NULL,
    rel        text NOT NULL,
    reason     text NOT NULL DEFAULT '',
    confidence real NOT NULL DEFAULT 0.7,
    evidence   jsonb,
    source     text NOT NULL DEFAULT 'llm',
    status     text NOT NULL DEFAULT 'active',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (src_type, src_key, dst_type, dst_key, rel)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_link_src ON knowledge_link (src_type, src_key, status);
CREATE INDEX IF NOT EXISTS idx_knowledge_link_dst ON knowledge_link (dst_type, dst_key, status);

CREATE TABLE IF NOT EXISTS knowledge_link_gen (
    node_type  text NOT NULL,
    node_key   text NOT NULL,
    model      text NOT NULL DEFAULT '',
    count      int NOT NULL DEFAULT 0,
    generated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (node_type, node_key)
);
