ALTER TABLE `activity_reports` ADD `role` text DEFAULT '' NOT NULL;--> statement-breakpoint
-- 講師の役割（event_participants.role）をやめる。講師を置く種類のイベントで決めていた役割を、活動報告書の役割に写す
UPDATE `activity_reports` SET `role` = CASE (
    SELECT `p`.`role` FROM `event_participants` `p`
    WHERE `p`.`event_id` = `activity_reports`.`event_id` AND `p`.`user_id` = `activity_reports`.`author_id`
  ) WHEN 'lecturer' THEN '講師' WHEN 'assistant' THEN '講師補助' ELSE '' END
WHERE `kind` = 'activity'
  AND coalesce((SELECT `c`.`has_lecturer` FROM `events` `e` JOIN `event_categories` `c` ON `c`.`id` = `e`.`category` WHERE `e`.`id` = `activity_reports`.`event_id`), 1) = 1;--> statement-breakpoint
-- まとめ報告書の担当者は指名（summary_writer_id）だけで決める。講師を置く種類で書き始めていないイベントは、講師（参加の対象者に限る）を指名したことにする
UPDATE `events` SET `summary_writer_id` = (
    SELECT `p`.`user_id` FROM `event_participants` `p`
    WHERE `p`.`event_id` = `events`.`id` AND `p`.`role` = 'lecturer' AND (`p`.`status` = 'going' OR `p`.`attended` = 1)
    LIMIT 1
  )
WHERE coalesce((SELECT `c`.`has_lecturer` FROM `event_categories` `c` WHERE `c`.`id` = `events`.`category`), 1) = 1
  AND NOT EXISTS (SELECT 1 FROM `activity_reports` `r` WHERE `r`.`event_id` = `events`.`id` AND `r`.`kind` = 'summary');
