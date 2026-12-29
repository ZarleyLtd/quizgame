-- Sounds with questions. They are kept in the same way as pictures: a question has one or the other, and its file
-- name goes in questions.picture. A sound's name includes its length in milliseconds, which the timings need.

update storage.buckets set file_size_limit = 512000, allowed_mime_types = array['image/jpeg', 'audio/wav'] where id = 'quizgame';

alter table quizgame.media drop constraint media_path_check;
alter table quizgame.media add constraint media_path_check check (path ~ '^[0-9a-f-]{36}(\.jpg|_[0-9]{1,5}\.wav)$');

comment on column quizgame.questions.picture is 'The picture or sound that goes with the question: a path in quizgame.media';
comment on column quizgame.rounds.picture_url is 'A temporary link to the picture or sound, the same for every screen';
