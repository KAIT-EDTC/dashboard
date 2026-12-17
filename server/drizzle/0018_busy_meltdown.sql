ALTER TABLE `events` ADD `report_mode` text DEFAULT 'full' NOT NULL;--> statement-breakpoint
-- 報告書を種類ではなくイベントごとに決める。今のイベントには、種類の設定（報告書・簡易報告書）を写す。種類が見つからなければ報告書を書く（今までの扱いと同じ）
UPDATE `events` SET `report_mode` = coalesce((
    SELECT CASE WHEN `c`.`has_report` = 1 THEN 'full' WHEN `c`.`has_light_report` = 1 THEN 'light' ELSE 'none' END
    FROM `event_categories` `c` WHERE `c`.`id` = `events`.`category`
  ), 'full');
