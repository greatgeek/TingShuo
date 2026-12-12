-- /clipmedia 只按片段查询，同一片段可以属于多个单词或语法点。
CREATE INDEX word_clip_segment_idx ON word_clip (segment_id);
CREATE INDEX grammar_clip_segment_idx ON grammar_clip (segment_id);
