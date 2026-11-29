PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_team_invitation` (
	`id` text PRIMARY KEY NOT NULL,
	`team_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`invited_by` text,
	`expires_at` integer,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	FOREIGN KEY (`team_id`) REFERENCES `team`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`invited_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
-- Recipient-specific tokens must not become shared links.
INSERT INTO `__new_team_invitation`("id", "team_id", "token_hash", "invited_by", "expires_at", "created_at") SELECT "id", "team_id", "token_hash", "invited_by", 0, "created_at" FROM `team_invitation`;--> statement-breakpoint
DROP TABLE `team_invitation`;--> statement-breakpoint
ALTER TABLE `__new_team_invitation` RENAME TO `team_invitation`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `team_invitation_token_hash_unique` ON `team_invitation` (`token_hash`);--> statement-breakpoint
CREATE INDEX `team_invitations_team_id_index` ON `team_invitation` (`team_id`);--> statement-breakpoint
CREATE INDEX `team_invitations_invited_by_index` ON `team_invitation` (`invited_by`);
