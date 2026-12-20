import type { ThreadMessage } from "@/hooks/types";

export type ThreadMessageActionsProps = {
	message: ThreadMessage;
	mailboxId: string | null;
	ownAddress?: string | null;
	ownAddresses?: string[];
	starOnly?: boolean;
	/** Star and unstar from the More menu instead of an icon (the subject row has the star). */
	starInMenu?: boolean;
};
