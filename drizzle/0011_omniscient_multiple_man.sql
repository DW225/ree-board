-- Stop before any board rewrite if data requires an explicit ownership decision.
CREATE TABLE `__board_visibility_preflight` (
  `invalid` integer CONSTRAINT `board_visibility_preflight` CHECK (`invalid` = 0)
);--> statement-breakpoint
INSERT INTO `__board_visibility_preflight` (`invalid`)
SELECT 1 FROM `board`
WHERE `visibility` NOT IN ('private', 'team')
   OR (`visibility` = 'private' AND `team_id` IS NOT NULL)
   OR (`team_id` IS NOT NULL AND NOT EXISTS (SELECT 1 FROM `team` WHERE `team`.`id` = `board`.`team_id`))
LIMIT 1;--> statement-breakpoint
DROP TABLE `__board_visibility_preflight`;--> statement-breakpoint
-- Old Team labels had direct access only; keep those grants and make the label Private.
UPDATE `board` SET `visibility` = 'private' WHERE `visibility` = 'team' AND `team_id` IS NULL;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_board` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`visibility` text DEFAULT 'private' NOT NULL,
	`team_id` text,
	`state` integer NOT NULL,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`user_id` text,
	FOREIGN KEY (`team_id`) REFERENCES `team`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "board_visibility_team_check" CHECK(("__new_board"."visibility" = 'private' AND "__new_board"."team_id" IS NULL) OR ("__new_board"."visibility" = 'team' AND "__new_board"."team_id" IS NOT NULL))
);
--> statement-breakpoint
INSERT INTO `__new_board`("id", "title", "description", "visibility", "team_id", "state", "created_at", "updated_at", "user_id") SELECT "id", "title", "description", "visibility", "team_id", "state", "created_at", "updated_at", "user_id" FROM `board`;--> statement-breakpoint
DROP TABLE `board`;--> statement-breakpoint
ALTER TABLE `__new_board` RENAME TO `board`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `board_state_index` ON `board` (`state`);--> statement-breakpoint
CREATE INDEX `board_team_id_index` ON `board` (`team_id`);
