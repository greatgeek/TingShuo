-- 点读绘本：扫描页 + 词热区（相对坐标）+ 用户阅读进度。
-- 内容全局共享；每个用户单独记录读到第几页。
CREATE TABLE picture_book (
    id                 TEXT PRIMARY KEY,
    group_no           INT  NOT NULL,
    seq                INT  NOT NULL,
    title              TEXT NOT NULL,
    title_kana         TEXT,
    page_count         INT  NOT NULL,
    cover_path         TEXT NOT NULL,
    audio_path         TEXT NOT NULL,
    audio_duration_sec INT,
    has_translation    BOOLEAN NOT NULL DEFAULT false,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_picture_book_group ON picture_book (group_no, seq);

CREATE TABLE picture_page (
    book_id      TEXT NOT NULL REFERENCES picture_book (id) ON DELETE CASCADE,
    page_no      INT  NOT NULL,
    image_path   TEXT NOT NULL,
    zh_image_path TEXT,
    width        INT  NOT NULL DEFAULT 0,
    height       INT  NOT NULL DEFAULT 0,
    PRIMARY KEY (book_id, page_no)
);

CREATE TABLE picture_hotspot (
    id         TEXT PRIMARY KEY,
    book_id    TEXT NOT NULL REFERENCES picture_book (id) ON DELETE CASCADE,
    page_no    INT  NOT NULL,
    surface    TEXT NOT NULL,
    lemma      TEXT,
    reading    TEXT,
    meaning    TEXT NOT NULL,
    pos        TEXT,
    x          REAL NOT NULL,
    y          REAL NOT NULL,
    w          REAL NOT NULL,
    h          REAL NOT NULL,
    sort_order INT  NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_picture_hotspot_page ON picture_hotspot (book_id, page_no, sort_order);

CREATE TABLE picture_progress (
    user_id    TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
    book_id    TEXT NOT NULL REFERENCES picture_book (id) ON DELETE CASCADE,
    last_page  INT  NOT NULL DEFAULT 1,
    finished   BOOLEAN NOT NULL DEFAULT false,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, book_id)
);
